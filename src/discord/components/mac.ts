// Maç sonucu akışı: kaptan bildirir (skor + kanıt) → onay kanalı → iki takım istatistik girer → yetkili onaylar → sonuç kanalı.
// customId'ler: mac:bildir | mac:bildir:<maç> (haftada iki maç varsa seçim) | mac:skorform:<maç> | mac:istatistik:<bildirim> | mac:oyuncu:<bildirim>:<takım>
//               mac:oyuncuform:<bildirim>:<takım> | mac:tamam:<bildirim>:<takım> | mac:onay:<bildirim> | mac:duzelt:<bildirim> | mac:duzeltform:<bildirim>
//               mac:geri:<bildirim> (yetkili onayı geri alır → bildirim yeniden bekler, maç puan tablosundan düşer)
//               mac:teyit:<bildirim> | mac:yanlis:<bildirim> | mac:yanlisform:<bildirim> (rakip kaptan skor teyidi)
//               mac:tekrar:<bildirim> (kopma: yetkili "tekrar oynatılsın" → bildirim silinir, maç sıradaki haftaya, hak düşmez)
// Geç onay: haftası kapanmış (krallık görselleri atılmış) bir sonuç onaylanınca o haftanın ödülleri yeniden hesaplanıp atılır.
// Süre: bir haftanın sonucu/istatistiği yalnızca o hafta "son paylaşılan hafta" iken girilir; 02:00'de sıradaki hafta atılınca kapanır.
// Ertelenen maç sıradaki haftada oynanır (play_round); "bu haftanın maçı" ona göre bulunur.

import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  type Attachment,
  type EmbedBuilder,
  type ButtonInteraction,
  type Guild,
  type Message,
  type MessageComponentInteraction,
  type ModalSubmitInteraction,
} from "discord.js";
import { activeCompetitionsForTeam, findLeagueById, type League } from "../../db/leagues.ts";
import { maxRound } from "../../db/matches.ts";
import { listMatchesPlayedIn, type Match } from "../../db/matches.ts";
import {
  MatchClosedError,
  ReportExistsError,
  addMedia,
  approveReport,
  createReport,
  findReportById,
  findReportByMatch,
  listMedia,
  listReportTeams,
  listStats,
  markStatsSubmitted,
  rescheduleForReplay,
  revokeApproval,
  setOpponentConfirm,
  setResultMessageId,
  setReviewMessageId,
  teamGoalsEntered,
  updateReportScore,
  upsertStat,
  type MatchReport,
  type MediaKind,
} from "../../db/reports.ts";
import { getGuildSettings, type GuildSettings } from "../../db/settings.ts";
import { findApplicationById, getRoster } from "../../db/teams.ts";
import { log } from "../../logger.ts";
import {
  MAC_FIELDS,
  MAC_IDS,
  buildCaptainStatsMessage,
  buildFixScoreModal,
  buildReviewButtons,
  buildReviewEmbed,
  buildScoreModal,
  buildStatModal,
  buildVideoModal,
  buildWrongScoreModal,
  INTERRUPTION_LABEL,
  reviewContent,
  type ReviewView,
} from "../../mac/view.ts";
import { cupGoldenGoalProblem, cupStageClosed } from "../../kupa/state.ts";
import { MEDIA_MAX_BYTES, isImageType, isVideoType, mediaExtension, parseScore, parseStat } from "../../mac/validation.ts";
import { postResultMessage } from "../../mac/post.ts";
import { postKings } from "../../istatistik/post.ts";
import { refreshLiveStandings } from "../../lig/live.ts";
import { findMatchById } from "../../db/matches.ts";
import { findOpenDisputeByReport } from "../../db/disputes.ts";
import { ITIRAZ_IDS } from "../../mac/dispute.ts";
import type { Interruption } from "../../db/reports.ts";
import { SCREENSHOTS_REQUIRED, replayRound } from "../../mac/validation.ts";
import { UploadError, saveUploadFromUrl, uploadAbsolutePath } from "../../storage/uploads.ts";
import { audit } from "../audit.ts";
import { captainContext, teamRef } from "../captain.ts";
import { isStaff } from "../permissions.ts";
import type { AppContext, ComponentHandler } from "../types.ts";
import { EPHEMERAL, msg, ui } from "../ui.ts";

export { MAC_IDS };

type Replyable = MessageComponentInteraction<"cached"> | ModalSubmitInteraction<"cached">;
type Payload = { embeds: EmbedBuilder[]; components?: ActionRowBuilder<ButtonBuilder>[] };

const FILES_PER_MESSAGE = 10;
const NO_PERMISSION = msg.error("Bu işlem için yetkin yok.", "Yetki yok");
const NOT_CAPTAIN = msg.error("Maç sonucu ve istatistik girişini yalnızca takım kaptanları (C1/C2) yapabilir.", "Kaptan değilsin");
const NOT_CONFIGURED = msg.error("Maç sonuç onay kanalı ayarlı değil; lig kartı → **Kanallar** → Maç kanalları ile seçilmeli (kupada kupa kartı → **Maç Kanalları**).", "Sistem hazır değil");
const DEADLINE_PASSED = msg.error("Bu haftanın süresi doldu (01:59). Sonuç bildirilmemişse maç 0-0 sayıldı; istatistik girişi kapandı.", "Süre doldu");

async function respond(interaction: Replyable, payload: Payload): Promise<void> {
  if (interaction.deferred || interaction.replied) await interaction.editReply(payload);
  else await interaction.reply({ ...payload, ...EPHEMERAL });
}

/** Dosya alanları Discord'da zorunlu değil (eski uygulamalar alanı göstermiyor); eksik dosyada bu ipucu da yazılır. İtiraz da kullanır. */
export const FILE_FIELD_HINT = "Formda dosya alanını görmüyorsan Discord uygulamanı güncelle ya da bilgisayardan / tarayıcıdan gönder.";

/** Formdaki dosyalar; alan hiç gelmediyse (dosya alanını göstermeyen eski uygulama) ya da boşsa boş liste. İtiraz da kullanır. */
export function uploadedFiles(interaction: ModalSubmitInteraction<"cached">, fieldId: string): Attachment[] {
  try {
    return [...(interaction.fields.getUploadedFiles(fieldId)?.values() ?? [])];
  } catch {
    return [];
  }
}

export const macHandler: ComponentHandler = {
  prefix: "mac",
  async execute(interaction, ctx) {
    const [, action, a1, a2] = interaction.customId.split(":");
    const n1 = a1 ? Number.parseInt(a1, 10) : Number.NaN;
    const n2 = a2 ? Number.parseInt(a2, 10) : Number.NaN;

    if (action === "bildir" && interaction.isButton()) return handleReportButton(interaction, ctx, Number.isInteger(n1) ? n1 : null);
    if (action === "skorform" && interaction.isModalSubmit() && Number.isInteger(n1)) return handleScoreForm(interaction, ctx, n1);
    if (action === "istatistik" && interaction.isButton() && Number.isInteger(n1)) return handleStatsButton(interaction, ctx, n1);
    if (action === "oyuncu" && interaction.isButton() && Number.isInteger(n1) && Number.isInteger(n2)) return handleAddPlayer(interaction, ctx, n1, n2);
    if (action === "oyuncuform" && interaction.isModalSubmit() && Number.isInteger(n1) && Number.isInteger(n2)) return handleAddPlayerForm(interaction, ctx, n1, n2);
    if (action === "tamam" && interaction.isButton() && Number.isInteger(n1) && Number.isInteger(n2)) return handleDone(interaction, ctx, n1, n2);
    if (action === "video" && interaction.isButton() && Number.isInteger(n1) && Number.isInteger(n2)) return handleAddVideo(interaction, ctx, n1, n2);
    if (action === "videoform" && interaction.isModalSubmit() && Number.isInteger(n1) && Number.isInteger(n2)) return handleAddVideoForm(interaction, ctx, n1, n2);
    if (action === "onay" && interaction.isButton() && Number.isInteger(n1)) return handleApprove(interaction, ctx, n1);
    if (action === "duzelt" && interaction.isButton() && Number.isInteger(n1)) return handleFixButton(interaction, ctx, n1);
    if (action === "duzeltform" && interaction.isModalSubmit() && Number.isInteger(n1)) return handleFixForm(interaction, ctx, n1);
    if (action === "geri" && interaction.isButton() && Number.isInteger(n1)) return handleRevoke(interaction, ctx, n1);
    if (action === "teyit" && interaction.isButton() && Number.isInteger(n1)) return handleConfirm(interaction, ctx, n1);
    if (action === "yanlis" && interaction.isButton() && Number.isInteger(n1)) return handleWrongButton(interaction, ctx, n1);
    if (action === "yanlisform" && interaction.isModalSubmit() && Number.isInteger(n1)) return handleWrongForm(interaction, ctx, n1);
    if (action === "tekrar" && interaction.isButton() && Number.isInteger(n1)) return handleReplay(interaction, ctx, n1);

    log.warn("Geçersiz maç customId", { customId: interaction.customId, userId: interaction.user.id });
    await respond(interaction, msg.error("Bu buton geçerli değil."));
  },
};

// ---------------------------------------------------------------- Ortak: lig, maç

/** Bildirim hâlâ girişe açık mı? (oynandığı hafta, ligin son paylaşılan haftası olmalı) */
function reportOpen(ctx: AppContext, report: MatchReport): League | null {
  const league = findLeagueById(ctx.db, report.leagueId);
  if (!league || league.status !== "active" || league.lastPostedRound !== report.round) return null;
  return league;
}

function reviewView(ctx: AppContext, report: MatchReport, league: League): ReviewView {
  const media = listMedia(ctx.db, report.id);
  const openDispute = findOpenDisputeByReport(ctx.db, report.id);
  return {
    ...(openDispute ? { openDisputeId: openDispute.id } : {}),
    canDispute: report.status === "approved" && league.status === "active" && league.lastPostedRound === report.round,
    leagueName: league.name,
    report,
    home: teamRef(ctx, report.homeTeamId),
    away: teamRef(ctx, report.awayTeamId),
    stats: listStats(ctx.db, report.id),
    teamStates: listReportTeams(ctx.db, report.id),
    mediaNames: {
      screenshots: media.filter((m) => m.kind !== "video").map((m) => m.path),
      videos: media.filter((m) => m.kind === "video").map((m) => m.path),
    },
    ...(report.decidedBy ? { decidedBy: report.decidedBy } : {}),
  };
}

async function fetchReviewMessage(guild: Guild, league: League, report: MatchReport): Promise<Message | null> {
  if (!league.resultReviewChannelId || !report.reviewMessageId) return null;
  try {
    const channel = await guild.channels.fetch(league.resultReviewChannelId);
    if (!channel || !channel.isTextBased()) return null;
    return await channel.messages.fetch(report.reviewMessageId);
  } catch {
    return null;
  }
}

/** Onay kanalındaki kartı güncel duruma getirir (dosyalar değişmez). İtiraz akışı da kullanır. */
export async function refreshReviewCard(ctx: AppContext, guild: Guild, reportId: number): Promise<void> {
  return refreshReview(ctx, guild, reportId);
}

async function refreshReview(ctx: AppContext, guild: Guild, reportId: number): Promise<void> {
  const report = findReportById(ctx.db, reportId);
  const league = report ? findLeagueById(ctx.db, report.leagueId) : null;
  if (!report || !league) return;
  const message = await fetchReviewMessage(guild, league, report);
  if (!message) return;
  const view = reviewView(ctx, report, league);
  try {
    await message.edit({
      content: report.status === "pending" ? reviewContent(view) : "",
      embeds: [buildReviewEmbed(view)],
      components: buildReviewButtons(report, { canDispute: view.canDispute ?? false, openDispute: view.openDisputeId !== undefined }),
    });
  } catch (err) {
    log.warn("Onay kartı güncellenemedi", { err, reportId });
  }
}

function captainStatsPayload(ctx: AppContext, report: MatchReport, teamId: number) {
  const opponentId = teamId === report.homeTeamId ? report.awayTeamId : report.homeTeamId;
  const state = listReportTeams(ctx.db, report.id).find((t) => t.teamId === teamId);
  return buildCaptainStatsMessage(report, teamRef(ctx, teamId), teamRef(ctx, opponentId).name, listStats(ctx.db, report.id, teamId), state);
}

// ---------------------------------------------------------------- Bildir

async function handleReportButton(interaction: ButtonInteraction<"cached">, ctx: AppContext, chosenMatchId: number | null): Promise<void> {
  const cap = captainContext(ctx, interaction.guildId, interaction.user.id);
  if (!cap) return void (await respond(interaction, NOT_CAPTAIN));

  // Takım aynı anda ligde ve kupada olabilir: her yarışmanın o an açık günü (son paylaşılan hafta / maç günü).
  const competitions = activeCompetitionsForTeam(ctx.db, cap.seasonId, cap.teamId);
  if (competitions.length === 0) return void (await respond(interaction, msg.error("Takımın devam eden bir ligde ya da kupada değil.", "Maç bulunamadı")));
  const posted = competitions.filter((l) => l.lastPostedRound > 0);
  if (posted.length === 0) return void (await respond(interaction, msg.info("Henüz haftanın fikstürü paylaşılmadı", "İlk hafta 02:00'de paylaşılır; sonra sonuç bildirilebilir.")));

  // Bu hafta oynanacak maçlar: haftanın maçı + (varsa) ertelenip bu haftaya kayan maç; kupada o günün kupa maçı.
  const mine = posted.flatMap((l) =>
    listMatchesPlayedIn(ctx.db, l.id, l.lastPostedRound)
      .filter((m) => m.homeTeamId === cap.teamId || m.awayTeamId === cap.teamId)
      .map((m) => ({ match: m, league: l })),
  );
  if (mine.length === 0) return void (await respond(interaction, msg.info("Bu hafta maçın yok", "Takımın bu hafta bay.")));
  const open = mine.filter((e) => e.match.status === "scheduled");
  if (chosenMatchId === null && open.length > 1) {
    // İki maç (ertelenen + haftanın maçı ya da lig + kupa): hangisini bildireceğini seçsin.
    const name = (id: number) => teamRef(ctx, id).name;
    const where = (e: (typeof open)[number]) => (e.league.cupId !== null ? e.league.name : `${e.match.round}. hafta`);
    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      ...open.slice(0, 5).map((e) => new ButtonBuilder().setCustomId(`${MAC_IDS.report}:${e.match.id}`).setLabel(`${name(e.match.homeTeamId)} - ${name(e.match.awayTeamId)} (${where(e)})`.slice(0, 80)).setEmoji("📝").setStyle(ButtonStyle.Primary)),
    );
    return void (await interaction.reply({ ...msg.info(`Bu hafta ${open.length} maçın var`, "Hangi maçın sonucunu bildireceksin?"), components: [row], ...EPHEMERAL }));
  }
  const entry = chosenMatchId === null ? (open[0] ?? mine[0]) : mine.find((e) => e.match.id === chosenMatchId);
  if (!entry) return void (await respond(interaction, msg.error("Bu maç bu haftanın maçı değil.", "Maç bulunamadı")));
  const { match, league } = entry;
  if (!league.resultReviewChannelId) return void (await respond(interaction, NOT_CONFIGURED));
  if (match.status === "forfeit") return void (await respond(interaction, msg.info("Bu maç hükmen sonuçlandı", "Sonuç girişi gerekmiyor.")));
  if (match.status === "played") {
    // Onaylı sonuç: haftası kapanana kadar itiraz açılabilir.
    const approved = findReportByMatch(ctx.db, match.id);
    if (approved?.status === "approved" && !findOpenDisputeByReport(ctx.db, approved.id) && !cupStageClosed(ctx.db, match.id)) {
      const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(ITIRAZ_IDS.open(approved.id)).setLabel("İtiraz Et").setEmoji("⚖️").setStyle(ButtonStyle.Secondary),
      );
      return void (await interaction.reply({ ...msg.info("Bu maçın sonucu onaylanmış", `**${approved.homeScore} - ${approved.awayScore}** puan tablosuna işlendi. Sonuca itirazın varsa kanıtla **İtiraz Et** (bu hafta 01:59'a kadar).`), components: [row], ...EPHEMERAL }));
    }
    return void (await respond(interaction, msg.info("Bu maçın sonucu işlenmiş", "Maç sonucu zaten kesinleşti.")));
  }

  const existing = findReportByMatch(ctx.db, match.id);
  if (existing) {
    // Rakip (ya da aynı takımdan diğer kaptan) bildirmiş: istatistik akışına geç.
    if (existing.status !== "pending") return void (await respond(interaction, msg.info("Bu maçın sonucu onaylanmış")));
    if (existing.reviewMessageId === null) return void (await resendReviewThenStats(interaction, ctx, existing, league, cap.teamId));
    await interaction.reply({ ...captainStatsPayload(ctx, existing, cap.teamId), ...EPHEMERAL });
    return;
  }

  await interaction.showModal(buildScoreModal(match.id, teamRef(ctx, match.homeTeamId), teamRef(ctx, match.awayTeamId)));
}

/** Aynı bildirim için art arda basılınca onay kartı iki kez gönderilmesin. */
const resendingReviews = new Set<number>();

/**
 * Bildirim kaydedildi ama onay kartı kanala hiç düşmedi (gönderim hatası, yeniden başlatma): kaptan Maç Sonucu Bildir'e yeniden
 * basınca kart yeniden gönderilir (yoksa kimse onaylayamaz, rakip teyit edemez), ardından kaptanın istatistik mesajı gelir.
 */
async function resendReviewThenStats(interaction: ButtonInteraction<"cached">, ctx: AppContext, report: MatchReport, league: League, teamId: number): Promise<void> {
  await interaction.deferReply(EPHEMERAL);
  const fresh = findReportById(ctx.db, report.id);
  if (!fresh) return void (await interaction.editReply(msg.info("Bu bildirim az önce silindi")));
  let failed = false;
  if (fresh.reviewMessageId === null && !resendingReviews.has(fresh.id)) {
    resendingReviews.add(fresh.id);
    try {
      failed = !(await postReview(ctx, interaction.guild, fresh, league));
      if (!failed) log.info("Onay kartı yeniden gönderildi", { reportId: fresh.id, by: interaction.user.id });
    } finally {
      resendingReviews.delete(fresh.id);
    }
  }
  const stats = captainStatsPayload(ctx, fresh, teamId);
  if (!failed) return void (await interaction.editReply(stats));
  const warning = ui.warning("Sonuç onay kanalına hâlâ gönderilemedi", "Yetkililere haber ver; kanal izinlerini kontrol etsinler. **Maç Sonucu Bildir**'e yeniden basınca (01:59'a kadar) tekrar denenir. İstatistiklerini yine girebilirsin.");
  await interaction.editReply({ ...stats, embeds: [warning, ...stats.embeds] });
}

interface SavedMedia {
  readonly kind: MediaKind;
  readonly path: string;
}

async function downloadScreenshots(ctx: AppContext, matchId: number, screenshots: readonly Attachment[]): Promise<SavedMedia[]> {
  const saved: SavedMedia[] = [];
  const stamp = Date.now();
  for (const [i, a] of screenshots.entries()) {
    const kind: MediaKind = i === 0 ? "half1" : "half2";
    const s = await saveUploadFromUrl(ctx.config.dataDir, `results/${matchId}`, `${kind}-${stamp}.${mediaExtension(a.contentType, a.name)}`, a.url, MEDIA_MAX_BYTES);
    saved.push({ kind, path: s.relativePath });
  }
  return saved;
}

async function downloadVideos(ctx: AppContext, matchId: number, videos: readonly Attachment[]): Promise<SavedMedia[]> {
  const saved: SavedMedia[] = [];
  const stamp = Date.now();
  for (const [i, a] of videos.entries()) {
    const s = await saveUploadFromUrl(ctx.config.dataDir, `results/${matchId}`, `video-${i + 1}-${stamp}.${mediaExtension(a.contentType, a.name)}`, a.url, MEDIA_MAX_BYTES);
    saved.push({ kind: "video", path: s.relativePath });
  }
  return saved;
}

async function handleScoreForm(interaction: ModalSubmitInteraction<"cached">, ctx: AppContext, matchId: number): Promise<void> {
  await interaction.deferReply(EPHEMERAL);
  const fail = (text: string) => interaction.editReply(msg.error(text, "Sonuç bildirilemedi"));

  const cap = captainContext(ctx, interaction.guildId, interaction.user.id);
  if (!cap) return void (await interaction.editReply(NOT_CAPTAIN));

  // Maç hâlâ bu haftanın maçı mı ve kaptan bu maçta mı?
  const found = activeCompetitionsForTeam(ctx.db, cap.seasonId, cap.teamId)
    .map((l) => ({ league: l, match: listMatchesPlayedIn(ctx.db, l.id, l.lastPostedRound).find((m) => m.id === matchId) }))
    .find((e) => e.match !== undefined);
  const league: League | undefined = found?.league;
  const match: Match | undefined = found?.match;
  if (!league || !match) return void (await interaction.editReply(DEADLINE_PASSED));
  if (!league.resultReviewChannelId) return void (await interaction.editReply(NOT_CONFIGURED));
  if (match.homeTeamId !== cap.teamId && match.awayTeamId !== cap.teamId) return void (await fail("Bu maç senin takımının maçı değil."));
  if (match.status !== "scheduled") return void (await fail("Bu maç zaten sonuçlanmış."));
  if (findReportByMatch(ctx.db, match.id)) return void (await fail("Bu maç için sonuç az önce bildirildi; **İstatistik Gir** ile devam et."));

  const score = parseScore(interaction.fields.getTextInputValue(MAC_FIELDS.score));
  if (!score.ok) return void (await fail(score.error));
  const golden = cupGoldenGoalProblem(ctx.db, match.id, score.value[0], score.value[1]);
  if (golden) return void (await fail(golden));

  const interruption = (interaction.fields.getStringSelectValues(MAC_FIELDS.interruption)[0] ?? "none") as Interruption;
  if (!(interruption in INTERRUPTION_LABEL)) return void (await fail("Kopma seçimi geçersiz."));
  const screenshots = uploadedFiles(interaction, MAC_FIELDS.screenshots);
  if (screenshots.length !== SCREENSHOTS_REQUIRED) return void (await fail(`İlk yarı ve ikinci yarı için iki ekran görüntüsü gerekli. ${FILE_FIELD_HINT}`));
  if (!screenshots.every((a) => isImageType(a.contentType))) return void (await fail("Ekran görüntüleri resim olmalı (PNG/JPG)."));

  let media: SavedMedia[];
  try {
    media = await downloadScreenshots(ctx, match.id, screenshots);
  } catch (err) {
    if (err instanceof UploadError) return void (await fail(err.message));
    throw err;
  }

  let report: MatchReport;
  try {
    report = createReport(ctx.db, {
      matchId: match.id,
      leagueId: league.id,
      round: match.playRound,
      homeTeamId: match.homeTeamId,
      awayTeamId: match.awayTeamId,
      homeScore: score.value[0],
      awayScore: score.value[1],
      reportedBy: interaction.user.id,
      reporterTeamId: cap.teamId,
      media,
      interruption,
    });
  } catch (err) {
    if (err instanceof ReportExistsError) return void (await fail("Bu maç için sonuç az önce bildirildi; **İstatistik Gir** ile devam et."));
    if (err instanceof MatchClosedError) return void (await fail("Sen formu gönderirken maç sonuçlandı (hükmen ya da süre doldu ve 0-0 yazıldı); bildirimin kaydedilmedi."));
    throw err;
  }
  log.info("Maç sonucu bildirildi", { reportId: report.id, matchId: match.id, leagueId: league.id, by: interaction.user.id, score: score.value });

  const posted = await postReview(ctx, interaction.guild, report, league);
  if (!posted) {
    await interaction.editReply({
      embeds: [ui.warning("Sonuç kaydedildi ama onay kanalına gönderilemedi", "Yetkililere haber ver; kanal izinlerini kontrol etsinler. **Maç Sonucu Bildir**'e yeniden basınca (01:59'a kadar) kart tekrar gönderilir. İstatistiklerini yine girebilirsin.")],
    });
  }
  await interaction.followUp({ ...captainStatsPayload(ctx, report, cap.teamId), ...EPHEMERAL });
  if (posted) {
    await interaction.editReply({
      embeds: [ui.success("Sonuç bildirildi", `**${teamRef(ctx, report.homeTeamId).name} ${report.homeScore} - ${report.awayScore} ${teamRef(ctx, report.awayTeamId).name}** onay kanalına düştü. Şimdi aşağıdan takımının istatistiklerini gir.`)],
    });
  }
}

export async function postReview(ctx: AppContext, guild: Guild, report: MatchReport, league: League): Promise<boolean> {
  try {
    const channel = await guild.channels.fetch(league.resultReviewChannelId!);
    if (!channel || !channel.isTextBased() || !channel.isSendable()) {
      log.error("Maç sonuç onay kanalı bulunamadı veya yazılabilir değil", { channelId: league.resultReviewChannelId, leagueId: league.id });
      return false;
    }
    const view = reviewView(ctx, report, league);
    const files = listMedia(ctx.db, report.id).map((m) => new AttachmentBuilder(uploadAbsolutePath(ctx.config.dataDir, m.path)));
    const card = { content: reviewContent(view), embeds: [buildReviewEmbed(view)], components: buildReviewButtons(report) };
    let message: Message;
    let rest = files.slice(FILES_PER_MESSAGE);
    try {
      message = await channel.send({ ...card, files: files.slice(0, FILES_PER_MESSAGE) });
    } catch (err) {
      // Dosyalar sunucunun yükleme sınırını aşmış olabilir: kart ve butonlar dosyasız da olsa kanala düşsün, yoksa kimse onaylayamaz.
      log.warn("Onay kartı dosyalarla gönderilemedi; dosyasız gönderiliyor", { err, reportId: report.id });
      message = await channel.send({ ...card, content: `${card.content}\n⚠️ Kanıt dosyaları gönderilemedi (bot diskinde: \`uploads/results/${report.matchId}\`).` });
      rest = [];
    }
    setReviewMessageId(ctx.db, report.id, message.id);
    try {
      for (let i = 0; i < rest.length; i += FILES_PER_MESSAGE) {
        await channel.send({ content: `KK videoları (devam) — bildirim #${report.id}`, files: rest.slice(i, i + FILES_PER_MESSAGE) });
      }
    } catch (err) {
      log.warn("Onay kartının devam dosyaları gönderilemedi (kart kanalda)", { err, reportId: report.id });
    }
    return true;
  } catch (err) {
    log.error("Maç sonucu onay kanalına gönderilemedi", { err, reportId: report.id });
    return false;
  }
}

// ---------------------------------------------------------------- İstatistik

/** Kaptan bu bildirimde hangi takım adına işlem yapabilir? (yalnızca kendi takımı) */
function captainTeamForReport(ctx: AppContext, guildId: string, userId: string, report: MatchReport): number | null {
  const cap = captainContext(ctx, guildId, userId);
  if (!cap) return null;
  return cap.teamId === report.homeTeamId || cap.teamId === report.awayTeamId ? cap.teamId : null;
}

async function handleStatsButton(interaction: ButtonInteraction<"cached">, ctx: AppContext, reportId: number): Promise<void> {
  const report = findReportById(ctx.db, reportId);
  if (!report) return void (await respond(interaction, msg.error("Bildirim bulunamadı.")));
  const teamId = captainTeamForReport(ctx, interaction.guildId, interaction.user.id, report);
  if (teamId === null) return void (await respond(interaction, msg.error("Bu maçtaki takımlardan birinin kaptanı olmalısın.", "Kaptan değilsin")));
  if (report.status !== "pending") return void (await respond(interaction, msg.info("Bu maçın sonucu onaylanmış; istatistik girişi kapandı")));
  if (!reportOpen(ctx, report)) return void (await respond(interaction, DEADLINE_PASSED));
  await interaction.reply({ ...captainStatsPayload(ctx, report, teamId), ...EPHEMERAL });
}

async function handleAddPlayer(interaction: ButtonInteraction<"cached">, ctx: AppContext, reportId: number, teamId: number): Promise<void> {
  const report = findReportById(ctx.db, reportId);
  if (!report) return void (await respond(interaction, msg.error("Bildirim bulunamadı.")));
  if (captainTeamForReport(ctx, interaction.guildId, interaction.user.id, report) !== teamId) return void (await respond(interaction, NOT_CAPTAIN));
  if (report.status !== "pending") return void (await respond(interaction, msg.info("Bu maçın sonucu onaylanmış; istatistik girişi kapandı")));
  if (!reportOpen(ctx, report)) return void (await respond(interaction, DEADLINE_PASSED));
  await interaction.showModal(buildStatModal(report.id, teamRef(ctx, teamId), getRoster(ctx.db, teamId)));
}

async function handleAddPlayerForm(interaction: ModalSubmitInteraction<"cached">, ctx: AppContext, reportId: number, teamId: number): Promise<void> {
  const report = findReportById(ctx.db, reportId);
  if (!report) return void (await respond(interaction, msg.error("Bildirim bulunamadı.")));
  if (captainTeamForReport(ctx, interaction.guildId, interaction.user.id, report) !== teamId) return void (await respond(interaction, NOT_CAPTAIN));
  if (report.status !== "pending") return void (await respond(interaction, msg.info("Bu maçın sonucu onaylanmış; istatistik girişi kapandı")));
  if (!reportOpen(ctx, report)) return void (await respond(interaction, DEADLINE_PASSED));

  const fail = (text: string) => respond(interaction, msg.error(text, "İstatistik kaydedilemedi"));
  const playerId = Number.parseInt(interaction.fields.getStringSelectValues(MAC_FIELDS.player)[0] ?? "", 10);
  const member = getRoster(ctx.db, teamId).find((m) => m.playerId === playerId);
  if (!member) return void (await fail("Oyuncu senin kadronda değil."));
  const goals = parseStat(interaction.fields.getTextInputValue(MAC_FIELDS.goals), "Gol");
  if (!goals.ok) return void (await fail(goals.error));
  const assists = parseStat(interaction.fields.getTextInputValue(MAC_FIELDS.assists), "Asist");
  if (!assists.ok) return void (await fail(assists.error));
  const cs = parseStat(interaction.fields.getTextInputValue(MAC_FIELDS.cs), "CS");
  if (!cs.ok) return void (await fail(cs.error));

  const teamScore = teamId === report.homeTeamId ? report.homeScore : report.awayScore;
  const others = teamGoalsEntered(ctx.db, report.id, teamId, playerId);
  // Yetkili skoru sonradan düşürdüyse girilenler zaten skoru aşıyor olabilir: toplamı artırmayan düzeltme (gol düşürmek) serbest.
  if (others + goals.value > teamScore && others + goals.value > teamGoalsEntered(ctx.db, report.id, teamId)) {
    return void (await fail(`Girilen goller (${others + goals.value}) takımın skorunu (${teamScore}) aşıyor. Diğer oyuncuların golleriyle birlikte toplam ${teamScore} olmalı.`));
  }

  upsertStat(ctx.db, report.id, teamId, playerId, goals.value, assists.value, cs.value);
  log.info("Maç istatistiği girildi", { reportId, teamId, playerId, goals: goals.value, assists: assists.value, cs: cs.value, by: interaction.user.id });
  await interaction.reply({ ...captainStatsPayload(ctx, report, teamId), ...EPHEMERAL });
  await refreshReview(ctx, interaction.guild, report.id);
}

async function handleDone(interaction: ButtonInteraction<"cached">, ctx: AppContext, reportId: number, teamId: number): Promise<void> {
  const report = findReportById(ctx.db, reportId);
  if (!report) return void (await respond(interaction, msg.error("Bildirim bulunamadı.")));
  if (captainTeamForReport(ctx, interaction.guildId, interaction.user.id, report) !== teamId) return void (await respond(interaction, NOT_CAPTAIN));
  if (report.status !== "pending") return void (await respond(interaction, msg.info("Bu maçın sonucu onaylanmış")));
  if (!reportOpen(ctx, report)) return void (await respond(interaction, DEADLINE_PASSED));

  markStatsSubmitted(ctx.db, report.id, teamId, interaction.user.id);
  log.info("Takım istatistikleri tamamlandı", { reportId, teamId, by: interaction.user.id });
  await interaction.update(captainStatsPayload(ctx, report, teamId));
  await refreshReview(ctx, interaction.guild, report.id);
}

// ---------------------------------------------------------------- KK videoları (isteğe bağlı, sonradan)

async function handleAddVideo(interaction: ButtonInteraction<"cached">, ctx: AppContext, reportId: number, teamId: number): Promise<void> {
  const report = findReportById(ctx.db, reportId);
  if (!report) return void (await respond(interaction, msg.error("Bildirim bulunamadı.")));
  if (captainTeamForReport(ctx, interaction.guildId, interaction.user.id, report) !== teamId) return void (await respond(interaction, NOT_CAPTAIN));
  if (report.status !== "pending") return void (await respond(interaction, msg.info("Bu maçın sonucu onaylanmış; video eklenemez")));
  if (!reportOpen(ctx, report)) return void (await respond(interaction, DEADLINE_PASSED));
  await interaction.showModal(buildVideoModal(report.id, teamRef(ctx, teamId)));
}

async function handleAddVideoForm(interaction: ModalSubmitInteraction<"cached">, ctx: AppContext, reportId: number, teamId: number): Promise<void> {
  await interaction.deferReply(EPHEMERAL);
  const report = findReportById(ctx.db, reportId);
  if (!report) return void (await respond(interaction, msg.error("Bildirim bulunamadı.")));
  if (captainTeamForReport(ctx, interaction.guildId, interaction.user.id, report) !== teamId) return void (await respond(interaction, NOT_CAPTAIN));
  if (report.status !== "pending") return void (await respond(interaction, msg.info("Bu maçın sonucu onaylanmış; video eklenemez")));
  if (!reportOpen(ctx, report)) return void (await respond(interaction, DEADLINE_PASSED));

  const fail = (text: string) => respond(interaction, msg.error(text, "Video eklenemedi"));
  const videos = uploadedFiles(interaction, MAC_FIELDS.videos);
  if (videos.length === 0) return void (await fail(`Video seçilmedi. ${FILE_FIELD_HINT}`));
  if (!videos.every((a) => isVideoType(a.contentType))) return void (await fail("Dosyalar video olmalı (MP4/MOV/WEBM)."));

  let media: SavedMedia[];
  try {
    media = await downloadVideos(ctx, report.matchId, videos);
  } catch (err) {
    if (err instanceof UploadError) return void (await fail(err.message));
    throw err;
  }
  addMedia(ctx.db, report.id, interaction.user.id, media);
  log.info("KK videosu eklendi", { reportId, teamId, count: media.length, by: interaction.user.id });

  // Onay kanalına videoları ayrı mesajla ekle, kartı güncelle.
  const reviewChannelId = findLeagueById(ctx.db, report.leagueId)?.resultReviewChannelId ?? null;
  let posted = false;
  try {
    const channel = reviewChannelId ? await interaction.guild.channels.fetch(reviewChannelId) : null;
    if (channel && channel.isTextBased() && channel.isSendable()) {
      const files = media.map((m) => new AttachmentBuilder(uploadAbsolutePath(ctx.config.dataDir, m.path)));
      for (let i = 0; i < files.length; i += FILES_PER_MESSAGE) {
        await channel.send({ content: `🎥 **${teamRef(ctx, teamId).name}** KK videoları — bildirim #${report.id}`, files: files.slice(i, i + FILES_PER_MESSAGE) });
      }
      posted = true;
    }
  } catch (err) {
    log.error("KK videoları onay kanalına gönderilemedi", { err, reportId });
  }
  await refreshReview(ctx, interaction.guild, report.id);
  await respond(interaction, posted ? msg.success("Video eklendi", `${media.length} video onay kanalına eklendi.`) : msg.warning("Video kaydedildi", "Onay kanalına gönderilemedi; yetkililere haber ver."));
}

// ---------------------------------------------------------------- Yetkili: onay / düzelt

/**
 * Onaylanmış bildirimin yayını: onay kartı yenilenir, sonuç kanalına (varsa aynı mesaj düzenlenerek) düşer, canlı tablo yenilenir;
 * haftası kapanmışsa krallık görselleri "geç onay" notuyla yeniden atılır. Demo senaryosu da bunu kullanır.
 */
export async function publishApproval(ctx: AppContext, guild: Guild, reportId: number): Promise<{ warning: string | null; late: boolean }> {
  const fresh = findReportById(ctx.db, reportId);
  const league = fresh ? findLeagueById(ctx.db, fresh.leagueId) : null;
  if (!fresh || !league) return { warning: "Bildirim bulunamadı.", late: false };
  await refreshReview(ctx, guild, reportId);
  const posted = await postResultMessage(ctx, guild, league.resultsChannelId, {
    leagueId: league.id,
    round: fresh.round,
    homeTeamId: fresh.homeTeamId,
    awayTeamId: fresh.awayTeamId,
    homeScore: fresh.homeScore,
    awayScore: fresh.awayScore,
    stats: listStats(ctx.db, fresh.id),
  }, fresh.resultMessageId);
  if (posted.messageId) setResultMessageId(ctx.db, reportId, posted.messageId);
  let warning = posted.warning;
  await refreshLiveStandings(ctx, guild, league.id);

  // Geç onay: bu haftanın krallık görselleri zaten atıldıysa (sıradaki hafta paylaşılmış, ligin son haftası 02:00'de kapanmış —
  // paylaşım bitti, nextPostAt boş — ya da lig bitmiş) yeniden hesapla ve at. Kupada krallık yok.
  const late = league.status === "finished" || league.lastPostedRound > fresh.round || (league.cupId === null && league.nextPostAt === null);
  if (late) {
    const kingsWarnings = await postKings(ctx, guild, league, fresh.round, { late: true }).catch((err: unknown) => {
      log.error("Geç onay: krallık güncellenemedi", { err, reportId });
      return ["Krallık görselleri güncellenemedi."];
    });
    if (kingsWarnings.length > 0) warning = [warning, ...kingsWarnings].filter(Boolean).join(" · ");
  }
  return { warning, late };
}

/** Skor sonradan düşürüldüyse (Skoru Düzelt) girilen goller skoru aşabilir: aşan her takım için bir satır. */
function goalsOverScore(ctx: AppContext, report: MatchReport): string[] {
  return [
    { teamId: report.homeTeamId, score: report.homeScore },
    { teamId: report.awayTeamId, score: report.awayScore },
  ].flatMap(({ teamId, score }) => {
    const goals = teamGoalsEntered(ctx.db, report.id, teamId);
    return goals > score ? [`**${teamRef(ctx, teamId).name}** için girilen gol (${goals}) skoru (${score}) aşıyor`] : [];
  });
}

/** Onay olmadıysa nedeni: bildirim az önce onaylandı / silindi ya da maç başka yoldan (hükmen, süre sonu 0-0) sonuçlandı. */
function approveRefused(ctx: AppContext, reportId: number): Payload {
  const report = findReportById(ctx.db, reportId);
  if (!report) return msg.info("Bu bildirim az önce silindi");
  if (report.status !== "pending") return msg.info("Bu sonuç az önce onaylandı");
  const match = findMatchById(ctx.db, report.matchId);
  if (match?.status === "forfeit") {
    return msg.error("Maç hükmenle sonuçlanmış; bu bildirim onaylanamaz. Bildirilen skor geçerliyse önce maç konusundaki **Hükmeni Geri Al** ile hükmeni geri alın, sonra onaylayın.", "Onaylanamadı");
  }
  if (match?.unreported) return msg.error("Maç süre sonunda sonucu bildirilmedi sayılıp 0-0 kapanmış; bu bildirim onaylanamaz.", "Onaylanamadı");
  return msg.error("Bu maç başka yoldan sonuçlanmış; bu bildirim onaylanamaz.", "Onaylanamadı");
}

async function handleApprove(interaction: ButtonInteraction<"cached">, ctx: AppContext, reportId: number): Promise<void> {
  const settings = getGuildSettings(ctx.db, interaction.guildId);
  if (!isStaff(interaction.member, settings)) return void (await respond(interaction, NO_PERMISSION));
  const report = findReportById(ctx.db, reportId);
  if (!report) return void (await respond(interaction, msg.error("Bildirim bulunamadı.")));
  if (report.status !== "pending") return void (await respond(interaction, msg.info("Bu sonuç zaten onaylanmış")));
  const league = findLeagueById(ctx.db, report.leagueId);
  if (!league) return void (await respond(interaction, msg.error("Lig bulunamadı.")));
  const golden = cupGoldenGoalProblem(ctx.db, report.matchId, report.homeScore, report.awayScore);
  if (golden) return void (await respond(interaction, msg.error(`${golden}\nEkran görüntüsüne bakıp **Skoru Düzelt** ile altın golle biten skoru yaz, sonra onayla.`, "Onaylanamadı")));
  // Girilen goller skoru aşıyorsa: kaptan hâlâ düzeltebiliyorken onay yok; istatistik girişi kapandıysa onaylanır, uyarı kalır.
  const over = goalsOverScore(ctx, report);
  if (over.length > 0 && reportOpen(ctx, report)) {
    return void (await respond(interaction, msg.error(`${over.join("\n")}\nKaptan oyuncunun golünü düşürüp istatistiği düzeltmeden onaylanamaz.`, "Onaylanamadı")));
  }

  await interaction.deferUpdate();
  if (!approveReport(ctx.db, reportId, interaction.user.id)) {
    return void (await interaction.followUp({ ...approveRefused(ctx, reportId), ...EPHEMERAL }));
  }
  const fresh = findReportById(ctx.db, reportId)!;
  log.info("Maç sonucu onaylandı", { reportId, matchId: report.matchId, by: interaction.user.id });
  const { warning, late } = await publishApproval(ctx, interaction.guild, reportId);
  const states = listReportTeams(ctx.db, reportId);
  const missing = states.filter((t) => !t.submittedAt).map((t) => teamRef(ctx, t.teamId).name);

  const view = reviewView(ctx, fresh, league);
  const overLine = over.length > 0 ? `⚠️ ${over.join("; ")}; istatistik girişi kapandığı için goller girildiği gibi işlendi` : null;
  await interaction.followUp({
    embeds: [
      ui.success("Sonuç onaylandı", `**${view.home.name} ${fresh.homeScore} - ${fresh.awayScore} ${view.away.name}** puan tablosuna işlendi${warning ? `\n⚠️ ${warning}` : ""}${missing.length > 0 ? `\nℹ️ İstatistik girmeyen: ${missing.join(", ")}` : ""}${overLine ? `\n${overLine}` : ""}`),
    ],
    ...EPHEMERAL,
  });
  await audit(ctx, interaction.guild, {
    action: "Maç sonucu onaylandı",
    actorId: interaction.user.id,
    kind: "success",
    lines: [
      `**Lig:** ${league.name} · ${fresh.round}. Hafta`,
      `**Maç:** ${view.home.name} ${fresh.homeScore} - ${fresh.awayScore} ${view.away.name} (bildirim #${fresh.id})`,
      ...(late ? ["🔁 Geç onay: haftanın krallık görselleri yeniden atıldı"] : []),
      ...(missing.length > 0 ? [`ℹ️ İstatistik girmeyen: ${missing.join(", ")}`] : []),
      ...(overLine ? [overLine] : []),
      ...(warning ? [`⚠️ ${warning}`] : []),
    ],
  });
}

// ---------------------------------------------------------------- Rakip kaptan skor teyidi

/** Basan kişi bildirimin RAKİP takımının kaptanı mı? Değilse cevap verilmiş, null döner. */
async function requireOpponentCaptain(interaction: Replyable, ctx: AppContext, reportId: number): Promise<{ report: MatchReport; league: League; teamId: number } | null> {
  const cap = captainContext(ctx, interaction.guildId, interaction.user.id);
  const report = findReportById(ctx.db, reportId);
  const league = report ? findLeagueById(ctx.db, report.leagueId) : null;
  let reject: Payload | null = null;
  if (!cap) reject = NOT_CAPTAIN;
  else if (!report || !league) reject = msg.error("Bildirim bulunamadı.");
  else if (report.status !== "pending") reject = msg.info("Bu sonuç zaten onaylanmış");
  else if (cap.teamId === report.reporterTeamId) reject = msg.error("Skor teyidi rakip takımın kaptanları içindir; bildiren takım kendi skorunu Skoru Düzelt ile değil yetkili aracılığıyla değiştirir.", "Rakip kaptan değilsin");
  else if (cap.teamId !== report.homeTeamId && cap.teamId !== report.awayTeamId) reject = msg.error("Bu maç senin takımının maçı değil.", "Yetki yok");
  if (reject || !cap || !report || !league) {
    await respond(interaction, reject ?? NOT_CAPTAIN);
    return null;
  }
  return { report, league, teamId: cap.teamId };
}

async function handleConfirm(interaction: ButtonInteraction<"cached">, ctx: AppContext, reportId: number): Promise<void> {
  const r = await requireOpponentCaptain(interaction, ctx, reportId);
  if (!r) return;
  await interaction.deferUpdate();
  if (!setOpponentConfirm(ctx.db, reportId, interaction.user.id, "confirmed", null)) return void (await interaction.followUp({ ...msg.info("Bu sonuç az önce onaylandı"), ...EPHEMERAL }));
  log.info("Rakip kaptan skoru teyit etti", { reportId, teamId: r.teamId, by: interaction.user.id });
  await refreshReview(ctx, interaction.guild, reportId);
  await interaction.followUp({ ...msg.success("Skor teyit edildi", `**${r.report.homeScore} - ${r.report.awayScore}** için iki kaptan hemfikir; yetkili tek tıkla onaylayabilir. Şimdi **İstatistik Gir** ile takımının istatistiklerini gir.`), ...EPHEMERAL });
}

async function handleWrongButton(interaction: ButtonInteraction<"cached">, ctx: AppContext, reportId: number): Promise<void> {
  const r = await requireOpponentCaptain(interaction, ctx, reportId);
  if (!r) return;
  await interaction.showModal(buildWrongScoreModal(r.report, teamRef(ctx, r.report.homeTeamId), teamRef(ctx, r.report.awayTeamId)));
}

async function handleWrongForm(interaction: ModalSubmitInteraction<"cached">, ctx: AppContext, reportId: number): Promise<void> {
  const r = await requireOpponentCaptain(interaction, ctx, reportId);
  if (!r) return;
  const score = parseScore(interaction.fields.getTextInputValue(MAC_FIELDS.score));
  if (!score.ok) return void (await respond(interaction, msg.error(score.error, "Skor okunamadı")));
  const golden = cupGoldenGoalProblem(ctx.db, r.report.matchId, score.value[0], score.value[1]);
  if (golden) return void (await respond(interaction, msg.error(golden, "Skor okunamadı")));
  await interaction.deferReply(EPHEMERAL);
  if (!setOpponentConfirm(ctx.db, reportId, interaction.user.id, "disputed", score.value)) return void (await interaction.editReply(msg.info("Bu sonuç az önce onaylandı")));
  log.info("Rakip kaptan skora itiraz etti (teyit)", { reportId, teamId: r.teamId, by: interaction.user.id, score: score.value });
  await refreshReview(ctx, interaction.guild, reportId);
  await interaction.editReply(msg.warning("Farklı skor kaydedildi", `Sen **${score.value[0]}-${score.value[1]}** dedin, bildiren **${r.report.homeScore}-${r.report.awayScore}**. Yetkili ekran görüntülerine bakıp Skoru Düzelt ile karar verir. İstatistiklerini yine girebilirsin.`));
}

// ---------------------------------------------------------------- Kopma: tekrar oynatılsın (yetkili)

async function handleReplay(interaction: ButtonInteraction<"cached">, ctx: AppContext, reportId: number): Promise<void> {
  const settings = getGuildSettings(ctx.db, interaction.guildId);
  if (!isStaff(interaction.member, settings)) return void (await respond(interaction, NO_PERMISSION));
  const report = findReportById(ctx.db, reportId);
  if (!report) return void (await respond(interaction, msg.error("Bildirim bulunamadı.")));
  if (report.status !== "pending") return void (await respond(interaction, msg.info("Bu sonuç onaylanmış; önce Onayı Geri Al")));
  const league = findLeagueById(ctx.db, report.leagueId);
  if (!league) return void (await respond(interaction, msg.error("Lig bulunamadı.")));
  const match = findMatchById(ctx.db, report.matchId);
  if (!match) return void (await respond(interaction, msg.error("Maç bulunamadı.")));
  // Bildirimin haftası değil maçın oynandığı hafta esas: ertelenip son haftaya kaymış maç var olmayan haftaya atılmasın.
  const target = replayRound(match.playRound, league.lastPostedRound, maxRound(ctx.db, league.id));
  if (target === null) return void (await respond(interaction, msg.error("Son haftada tekrar için kayacak hafta yok; skoru düzeltip onaylayın ya da hükmen kararı verin.", "Tekrar oynatılamaz")));
  const home = teamRef(ctx, report.homeTeamId);
  const away = teamRef(ctx, report.awayTeamId);

  await interaction.deferUpdate();
  const newRound = rescheduleForReplay(ctx.db, reportId, target);
  if (newRound === null) return void (await interaction.followUp({ ...msg.info("Bu bildirim az önce değişti (onaylandı ya da silindi)"), ...EPHEMERAL }));
  log.info("Kopma: maç tekrar oynatılacak", { reportId, matchId: report.matchId, newRound, by: interaction.user.id });
  try {
    await interaction.message.edit({
      content: `${[...home.captainIds, ...away.captainIds].map((id) => `<@${id}>`).join(" ")} — yetkili kararı: maç **tekrar oynanacak**.`,
      embeds: [ui.warning("Tekrar oynatılacak", `**${home.name} - ${away.name}** (${report.round}. hafta) tamamlanamadı; yetkili kararıyla **${newRound}. haftada** yeniden oynanır. Erteleme hakkı düşmez; saat ayarlama o hafta yeniden açılır. Bu bildirim ve istatistikleri silindi.`)],
      components: [],
    });
  } catch (err) {
    log.warn("Tekrar kartı düzenlenemedi", { err, reportId });
  }
  await interaction.followUp({ ...msg.success("Tekrar oynatılacak", `Maç ${newRound}. haftaya alındı.`), ...EPHEMERAL });
  await audit(ctx, interaction.guild, {
    action: "Maç tekrar oynatılacak (kopma)",
    actorId: interaction.user.id,
    kind: "warning",
    lines: [`**Lig:** ${league.name} · ${report.round}. hafta → ${newRound}. hafta`, `**Maç:** ${home.name} - ${away.name} · bildirim #${reportId} silindi`],
  });
}

// ---------------------------------------------------------------- Onayı geri al (yetkili)

async function handleRevoke(interaction: ButtonInteraction<"cached">, ctx: AppContext, reportId: number): Promise<void> {
  const settings = getGuildSettings(ctx.db, interaction.guildId);
  if (!isStaff(interaction.member, settings)) return void (await respond(interaction, NO_PERMISSION));
  const report = findReportById(ctx.db, reportId);
  if (!report) return void (await respond(interaction, msg.error("Bildirim bulunamadı.")));
  if (report.status !== "approved") return void (await respond(interaction, msg.info("Bu sonuç zaten onay bekliyor")));
  const league = findLeagueById(ctx.db, report.leagueId);
  if (!league) return void (await respond(interaction, msg.error("Lig bulunamadı.")));
  if (league.status === "finished") return void (await respond(interaction, msg.error("Lig kapatılıp arşivlendi; sonuçlar kilitli.", "Kilitli")));
  const match = findMatchById(ctx.db, report.matchId);
  if (!match || match.status !== "played") return void (await respond(interaction, msg.error("Bu maç başka yoldan sonuçlanmış (hükmen); onay geri alınamaz.")));
  // Kupada sonraki tur açıldıysa turu geçenler ve eşleşmeler belli: önceki aşamanın sonucu değişmez.
  if (cupStageClosed(ctx.db, report.matchId)) return void (await respond(interaction, msg.error("Kupanın bu aşaması kapandı (sonraki tur açıldı ya da kupa bitti); sonuç artık değiştirilemez.", "Kilitli")));

  await interaction.deferUpdate();
  if (!revokeApproval(ctx.db, reportId)) return void (await interaction.followUp({ ...msg.info("Onay az önce geri alınmış"), ...EPHEMERAL }));
  log.info("Maç sonucu onayı geri alındı", { reportId, matchId: report.matchId, by: interaction.user.id });
  await refreshReview(ctx, interaction.guild, reportId);
  await refreshLiveStandings(ctx, interaction.guild, league.id);
  const view = reviewView(ctx, findReportById(ctx.db, reportId)!, league);
  await interaction.followUp({
    embeds: [
      ui.warning(
        "Onay geri alındı",
        `**${view.home.name} ${report.homeScore} - ${report.awayScore} ${view.away.name}** puan tablosundan düştü; bildirim yeniden onay bekliyor. **Skoru Düzelt** ile düzeltip **Onayla** deyin — sonuç kanalındaki mesaj düzenlenir${league.lastPostedRound > report.round ? ", haftanın krallık görselleri yeniden atılır" : ""}.`,
      ),
    ],
    ...EPHEMERAL,
  });
  await audit(ctx, interaction.guild, {
    action: "Maç sonucu onayı geri alındı",
    actorId: interaction.user.id,
    kind: "warning",
    lines: [`**Lig:** ${league.name} · ${report.round}. Hafta`, `**Maç:** ${view.home.name} ${report.homeScore} - ${report.awayScore} ${view.away.name} (bildirim #${report.id})`],
  });
}

async function handleFixButton(interaction: ButtonInteraction<"cached">, ctx: AppContext, reportId: number): Promise<void> {
  const settings = getGuildSettings(ctx.db, interaction.guildId);
  if (!isStaff(interaction.member, settings)) return void (await respond(interaction, NO_PERMISSION));
  const report = findReportById(ctx.db, reportId);
  if (!report) return void (await respond(interaction, msg.error("Bildirim bulunamadı.")));
  if (report.status !== "pending") return void (await respond(interaction, msg.info("Onaylanmış sonuç düzeltilemez")));
  await interaction.showModal(buildFixScoreModal(report, teamRef(ctx, report.homeTeamId), teamRef(ctx, report.awayTeamId)));
}

async function handleFixForm(interaction: ModalSubmitInteraction<"cached">, ctx: AppContext, reportId: number): Promise<void> {
  const settings = getGuildSettings(ctx.db, interaction.guildId);
  if (!isStaff(interaction.member, settings)) return void (await respond(interaction, NO_PERMISSION));
  const report = findReportById(ctx.db, reportId);
  if (!report) return void (await respond(interaction, msg.error("Bildirim bulunamadı.")));
  const score = parseScore(interaction.fields.getTextInputValue(MAC_FIELDS.score));
  if (!score.ok) return void (await respond(interaction, msg.error(score.error, "Skor düzeltilemedi")));
  const golden = cupGoldenGoalProblem(ctx.db, report.matchId, score.value[0], score.value[1]);
  if (golden) return void (await respond(interaction, msg.error(golden, "Skor düzeltilemedi")));
  if (!updateReportScore(ctx.db, reportId, score.value[0], score.value[1])) {
    return void (await respond(interaction, msg.info("Onaylanmış sonuç düzeltilemez")));
  }
  // Skor düştüyse kaptanların daha önce girdiği goller yeni skoru aşabilir.
  const fixed = findReportById(ctx.db, reportId)!;
  const over = goalsOverScore(ctx, fixed);
  const overNote =
    over.length === 0
      ? ""
      : `\n${over.map((l) => `⚠️ ${l}`).join("\n")}\n${reportOpen(ctx, fixed) ? "Kaptan istatistiği düzeltmeden onaylanamaz." : "İstatistik girişi kapandığı için kaptan düzeltemez; onaylanırsa goller girildiği gibi işlenir."}`;
  log.info("Maç skoru düzeltildi", { reportId, by: interaction.user.id, from: [report.homeScore, report.awayScore], to: score.value });
  await refreshReview(ctx, interaction.guild, reportId);
  const home = teamRef(ctx, report.homeTeamId).name;
  const away = teamRef(ctx, report.awayTeamId).name;
  await respond(interaction, msg.success("Skor düzeltildi", `${home} **${score.value[0]} - ${score.value[1]}** ${away} (önce ${report.homeScore}-${report.awayScore})${overNote}`));
  await audit(ctx, interaction.guild, {
    action: "Maç skoru düzeltildi",
    actorId: interaction.user.id,
    lines: [`**Maç:** ${home} - ${away} (bildirim #${reportId})`, `**Önce:** ${report.homeScore}-${report.awayScore} → **Sonra:** ${score.value[0]}-${score.value[1]}`],
  });
}
