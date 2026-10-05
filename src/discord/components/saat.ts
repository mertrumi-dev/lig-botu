// Saat ayarlama akışı: hafta paylaşılınca kaptanlar "Saat Ayarla" ile maçını görür → saat teklifi (20:00–02:00) → rakip kaptanlar
// etiketlenir → Kabul Et / yeni teklif / Hükmen Ver / Ertele. Kesinleşen saat günün maçları kanalına, hükmen sonuç kanalına düşer.
// customId'ler: saat:ayarla:<lig> | saat:teklif:<maç> | saat:teklifform:<maç> | saat:kabul:<maç>:<teklif>
//               saat:hukmen:<maç> | saat:hukmenonay:<maç> | saat:ertele:<maç> | saat:erteleonay:<maç>
// Yalnızca iki takımın C1/C2 kaptanları işlem yapar; süre dolunca (20:00 / 20:30) butonlar kapanır, karar scheduler'da verilir.
// Ek akışlar (2026-09-20): karşılıklı erteleme (rakibe sor; kabul / red / 1 saat → ertelenir, hak her durumda talebi açandan düşer), rakip gelmedi (kesin saat + bekleme süresi,
// oda ekran görüntüsü, yetkili onayı → hükmen, gelmeyenin hükmen hakkı düşer), yetkili hükmen/erteleme geri alma. Mesajlar maçın konusuna (thread) düşer.
// Yetkili "Saat Ata" (TYL kural 2.1): taraflar anlaşamazsa saat yönetim tarafından belirlenir; bu haftanın açık/anlaşılmış/teklifsiz maçında.

import { TimestampStyles, time, type ActionRowBuilder, type ButtonBuilder, type ButtonInteraction, type EmbedBuilder, type MessageComponentInteraction, type ModalSubmitInteraction } from "discord.js";
import { activeCompetitionsForTeam, findLeagueById } from "../../db/leagues.ts";
import { SchedulingError, acceptProposal, addProposal, requestPostpone, resolveForfeit, resolveMutualPostpone, undoForfeit, undoPostpone } from "../../db/scheduling.ts";
import { NoShowExistsError, contestClaim, createClaim, decideClaim, findClaimById, setClaimMessage } from "../../db/noshow.ts";
import { refreshLiveStandings } from "../../lig/live.ts";
import { MEDIA_MAX_BYTES, isImageType, mediaExtension } from "../../mac/validation.ts";
import { UploadError, saveUploadFromUrl, uploadAbsolutePath } from "../../storage/uploads.ts";
import { isStaff } from "../permissions.ts";
import { getGuildSettings } from "../../db/settings.ts";
import { closeMatchThread } from "../../saat/thread.ts";
import { FORFEIT_RIGHTS_PER_HALF, FORFEIT_SCORE, POSTPONE_RIGHTS_PER_HALF } from "../../lig/validation.ts";
import { log } from "../../logger.ts";
import { noShowPayload, postponeAnsweredPayload, postponeRequestPayload } from "../../saat/images.ts";
import { afterForfeit, applyAuto, applyStaffTime, applyUnilateralPostpone, closeProposalMessage, deleteForfeitResult, finishMatchThread, postDailyMatch, postForfeitResult, sendProposalMessage, sendToMatch } from "../../saat/flow.ts";
import { loadMatchView, loadTeamViews } from "../../saat/state.ts";
import { applyLateResultDeadline, roundClosed } from "../../saat/deadline.ts";
import { cupStageClosed } from "../../kupa/state.ts";
import { findReportByMatch } from "../../db/reports.ts";
import { EXTEND_BY_MS, EXTEND_WITHIN_MS, NOSHOW_WAIT_MIN, POSTPONE_REQUEST_TTL_MS, PROPOSALS_PER_TEAM, formatTime, middleTime, parseTimeOption } from "../../saat/time.ts";
import { AttachmentBuilder } from "discord.js";
import {
  SAAT_FIELDS,
  SAAT_IDS,
  buildCaptainPanel,
  buildForfeitConfirm,
  buildNoShowModal,
  buildPostponeConfirm,
  buildStaffTimeModal,
  buildTimeModal,
  noShowAvailable,
  opponentOf,
  rightsOf,
  statusLine,
  teamOf,
  turnTeamId,
  type MatchView,
} from "../../saat/view.ts";
import { audit } from "../audit.ts";
import { captainContext, type CaptainContext } from "../captain.ts";
import type { AppContext, ComponentHandler } from "../types.ts";
import { EPHEMERAL, msg, ui, withWarnings } from "../ui.ts";

export { SAAT_IDS };

type Replyable = MessageComponentInteraction<"cached"> | ModalSubmitInteraction<"cached">;
type Payload = { embeds: EmbedBuilder[]; components?: ActionRowBuilder<ButtonBuilder>[] };

const NOT_CAPTAIN = msg.error("Saat ayarlamayı yalnızca takım kaptanları (C1/C2) yapabilir.", "Kaptan değilsin");

async function respond(interaction: Replyable, payload: Payload): Promise<void> {
  if (interaction.deferred || interaction.replied) await interaction.editReply(payload);
  else await interaction.reply({ ...payload, ...EPHEMERAL });
}

export const saatHandler: ComponentHandler = {
  prefix: "saat",
  async execute(interaction, ctx) {
    const [, action, a1, a2] = interaction.customId.split(":");
    const n1 = a1 ? Number.parseInt(a1, 10) : Number.NaN;
    const n2 = a2 ? Number.parseInt(a2, 10) : Number.NaN;

    if (action === "ayarla" && interaction.isButton() && Number.isInteger(n1)) return handlePanel(interaction, ctx, n1);
    if (action === "teklif" && interaction.isButton() && Number.isInteger(n1)) return handleProposeButton(interaction, ctx, n1);
    if (action === "teklifform" && interaction.isModalSubmit() && Number.isInteger(n1)) return handleProposeForm(interaction, ctx, n1);
    if (action === "kabul" && interaction.isButton() && Number.isInteger(n1) && Number.isInteger(n2)) return handleAccept(interaction, ctx, n1, n2);
    if (action === "hukmen" && interaction.isButton() && Number.isInteger(n1)) return handleForfeitAsk(interaction, ctx, n1);
    if (action === "hukmenonay" && interaction.isButton() && Number.isInteger(n1)) return handleForfeit(interaction, ctx, n1);
    if (action === "ertele" && interaction.isButton() && Number.isInteger(n1)) return handlePostponeAsk(interaction, ctx, n1);
    if (action === "erteleonay" && interaction.isButton() && Number.isInteger(n1)) return handlePostpone(interaction, ctx, n1);
    if (action === "ertelekabul" && interaction.isButton() && Number.isInteger(n1)) return handlePostponeAnswer(interaction, ctx, n1, true);
    if (action === "ertelered" && interaction.isButton() && Number.isInteger(n1)) return handlePostponeAnswer(interaction, ctx, n1, false);
    if (action === "gelmedi" && interaction.isButton() && Number.isInteger(n1)) return handleNoShowButton(interaction, ctx, n1);
    if (action === "gelmediform" && interaction.isModalSubmit() && Number.isInteger(n1)) return handleNoShowForm(interaction, ctx, n1);
    if (action === "geldik" && interaction.isButton() && Number.isInteger(n1)) return handleNoShowContest(interaction, ctx, n1);
    if (action === "gelmedionay" && interaction.isButton() && Number.isInteger(n1)) return handleNoShowDecision(interaction, ctx, n1, true);
    if (action === "gelmedired" && interaction.isButton() && Number.isInteger(n1)) return handleNoShowDecision(interaction, ctx, n1, false);
    if (action === "hukmengeri" && interaction.isButton() && Number.isInteger(n1)) return handleUndoForfeit(interaction, ctx, n1);
    if (action === "ertelegeri" && interaction.isButton() && Number.isInteger(n1)) return handleUndoPostpone(interaction, ctx, n1);
    if (action === "saatata" && interaction.isButton() && Number.isInteger(n1)) return handleStaffTimeButton(interaction, ctx, n1);
    if (action === "saatataform" && interaction.isModalSubmit() && Number.isInteger(n1)) return handleStaffTimeForm(interaction, ctx, n1);

    log.warn("Geçersiz saat customId", { customId: interaction.customId, userId: interaction.user.id });
    await respond(interaction, msg.error("Bu buton geçerli değil."));
  },
};

// ---------------------------------------------------------------- Ortak kontrol

interface Acting {
  readonly cap: CaptainContext;
  readonly view: MatchView;
}

/** Basan kişi bu maçın kaptanı mı ve maç hâlâ saat ayarlamaya açık mı? Değilse cevap verilmiş, null döner. */
async function requireOpenMatch(interaction: Replyable, ctx: AppContext, matchId: number): Promise<Acting | null> {
  const cap = captainContext(ctx, interaction.guildId, interaction.user.id);
  const view = cap ? loadMatchView(ctx, matchId) : null;
  let reject: Payload | null = null;
  if (!cap) reject = NOT_CAPTAIN;
  else if (!view) reject = msg.error("Bu maç için saat ayarlama bulunamadı.");
  else if (view.match.homeTeamId !== cap.teamId && view.match.awayTeamId !== cap.teamId) reject = msg.error("Bu maç senin takımının maçı değil.", "Yetki yok");
  else if (view.scheduling.status !== "open") reject = msg.info("Bu maçın saat ayarlaması kapandı", statusLine(view));
  else if (view.match.status !== "scheduled") reject = msg.info("Bu maç sonuçlanmış", "Saat ayarlaması gerekmiyor.");
  else if (Date.now() >= new Date(view.scheduling.deadlineAt).getTime()) reject = msg.error("Saat ayarlama süresi doldu; karar birazdan otomatik verilecek.", "Süre doldu");
  else if (view.scheduling.postponeRequestedBy !== null) {
    reject = msg.error(`Erteleme talebi bekliyor; **${teamOf(view, view.scheduling.postponeRequestedBy).name}** talebine rakip Kabul/Red demeden (ya da 1 saat dolmadan) bu maçta başka işlem yapılamaz.`, "Erteleme talebi bekliyor");
  } else if (turnTeamId(view) !== null && turnTeamId(view) !== cap.teamId) {
    // Sıra tabanlı: teklif gönderen takım, rakip yanıtlayana kadar (kabul / yeni teklif / hükmen / ertele) hiçbir işlem yapamaz.
    reject = msg.error(
      `Takımının teklifi bekleniyor; **${opponentOf(view, cap.teamId).name}** kaptanları kabul edene ya da yeni saat gönderene kadar bu maçta işlem yapamazsın. Teklif mesajındaki butonlar rakip kaptanlar içindir.`,
      "Sıra rakipte",
    );
  }
  if (reject || !cap || !view) {
    await respond(interaction, reject ?? NOT_CAPTAIN);
    return null;
  }
  return { cap, view };
}

// ---------------------------------------------------------------- Panel

async function handlePanel(interaction: ButtonInteraction<"cached">, ctx: AppContext, leagueId: number): Promise<void> {
  const cap = captainContext(ctx, interaction.guildId, interaction.user.id);
  if (!cap) return void (await respond(interaction, NOT_CAPTAIN));
  const league = findLeagueById(ctx.db, leagueId);
  // Takım aynı anda ligde ve kupada olabilir; butonun geldiği yarışmada mı?
  const inIt = activeCompetitionsForTeam(ctx.db, cap.seasonId, cap.teamId).some((l) => l.id === leagueId);
  if (!league || league.status !== "active" || !inIt) {
    return void (await respond(interaction, msg.error(`Takımın ${league?.cupId != null ? "bu kupada" : "bu ligde"} değil ya da ${league?.cupId != null ? "kupa" : "lig"} bitti.`, "Maç bulunamadı")));
  }
  const views = loadTeamViews(ctx, league, cap.teamId);
  await respond(interaction, buildCaptainPanel(league.lastPostedRound, views, cap.teamId));
}

// ---------------------------------------------------------------- Saat teklifi

async function handleProposeButton(interaction: ButtonInteraction<"cached">, ctx: AppContext, matchId: number): Promise<void> {
  const acting = await requireOpenMatch(interaction, ctx, matchId);
  if (!acting) return;
  const r = rightsOf(acting.view, acting.cap.teamId);
  if (r.proposalsUsed >= PROPOSALS_PER_TEAM) {
    return void (await respond(interaction, msg.error(`Bu maç için ${PROPOSALS_PER_TEAM} teklif hakkını kullandın. Rakibin teklifini kabul edebilirsin.`, "Teklif hakkın bitti")));
  }
  await interaction.showModal(buildTimeModal(acting.view));
}

async function handleProposeForm(interaction: ModalSubmitInteraction<"cached">, ctx: AppContext, matchId: number): Promise<void> {
  await interaction.deferReply(EPHEMERAL);
  const acting = await requireOpenMatch(interaction, ctx, matchId);
  if (!acting) return;
  const timeMin = parseTimeOption(interaction.fields.getStringSelectValues(SAAT_FIELDS.time)[0]);
  if (timeMin === null) return void (await interaction.editReply(msg.error("Geçerli bir saat seçilmedi.", "Teklif gönderilemedi")));

  let result;
  try {
    result = addProposal(ctx.db, matchId, acting.cap.teamId, timeMin, interaction.user.id, {
      perTeam: PROPOSALS_PER_TEAM, now: new Date(), extendWithinMs: EXTEND_WITHIN_MS, extendByMs: EXTEND_BY_MS,
    });
  } catch (err) {
    if (err instanceof SchedulingError) return void (await interaction.editReply(msg.error(err.message, "Teklif gönderilemedi")));
    throw err;
  }
  const view = loadMatchView(ctx, matchId)!;
  const opp = opponentOf(view, acting.cap.teamId);
  log.info("Saat teklifi gönderildi", { matchId, teamId: acting.cap.teamId, timeMin, by: interaction.user.id, extended: Boolean(result.extendedTo), exhausted: result.exhausted });

  if (result.exhausted) {
    // İki takım da 3 teklifi bitirdi: anlaşma yok, ilk tekliflerin ortası.
    const first = (teamId: number) => view.proposals.find((p) => p.teamId === teamId)!.timeMin;
    const mid = middleTime(first(view.match.homeTeamId), first(view.match.awayTeamId));
    await applyAuto(ctx, interaction.guild, matchId, mid);
    return void (await interaction.editReply(
      msg.warning("Anlaşma olmadı — saat otomatik belirlendi", `İki takım da ${PROPOSALS_PER_TEAM} teklifini bitirdi. İlk tekliflerin ortası **${formatTime(mid)}** günün maçlarına yazıldı.`),
    ));
  }

  const warning = await sendProposalMessage(ctx, interaction.guild, acting.view, view, result.proposal, result.extendedTo);
  const done = ui.success(
    `Teklif gönderildi: ${formatTime(timeMin)}`,
    [
      `**${opp.name}** kaptanları etiketlendi; kabul ederse maç saati kesinleşir.`,
      `Kalan teklif hakkın: **${PROPOSALS_PER_TEAM - rightsOf(view, acting.cap.teamId).proposalsUsed}**/${PROPOSALS_PER_TEAM}`,
      ...(result.extendedTo ? [`⏱️ İlk teklif son 30 dakikada geldi; süre 30 dk uzatıldı → ${time(result.extendedTo, TimestampStyles.ShortTime)}.`] : []),
    ].join("\n"),
  );
  await interaction.editReply({ embeds: [withWarnings(done, warning ? [warning] : [])] });
}

// ---------------------------------------------------------------- Kabul

async function handleAccept(interaction: ButtonInteraction<"cached">, ctx: AppContext, matchId: number, proposalId: number): Promise<void> {
  await interaction.deferReply(EPHEMERAL);
  const acting = await requireOpenMatch(interaction, ctx, matchId);
  if (!acting) return;
  let accepted;
  try {
    accepted = acceptProposal(ctx.db, matchId, proposalId, acting.cap.teamId, interaction.user.id);
  } catch (err) {
    if (err instanceof SchedulingError) return void (await interaction.editReply(msg.error(err.message, "Kabul edilemedi")));
    throw err;
  }
  const view = loadMatchView(ctx, matchId)!;
  log.info("Saat teklifi kabul edildi", { matchId, teamId: acting.cap.teamId, timeMin: accepted.timeMin, by: interaction.user.id });
  const warning = await postDailyMatch(ctx, interaction.guild, view, { kind: "time", timeMin: accepted.timeMin, auto: false });
  await closeProposalMessage(ctx, interaction.guild, view);
  const done = ui.success(`Maç saati kesinleşti: ${formatTime(accepted.timeMin)}`, `**${view.home.name} - ${view.away.name}** günün maçlarına yazıldı.`);
  await interaction.editReply({ embeds: [withWarnings(done, warning ? [warning] : [])] });
}

// ---------------------------------------------------------------- Hükmen

async function handleForfeitAsk(interaction: ButtonInteraction<"cached">, ctx: AppContext, matchId: number): Promise<void> {
  const acting = await requireOpenMatch(interaction, ctx, matchId);
  if (!acting) return;
  if (rightsOf(acting.view, acting.cap.teamId).forfeitUsed >= FORFEIT_RIGHTS_PER_HALF) {
    return void (await respond(interaction, msg.error(`Bu devrede ${FORFEIT_RIGHTS_PER_HALF} hükmen hakkını kullandın.`, "Hükmen hakkın bitti")));
  }
  await respond(interaction, buildForfeitConfirm(acting.view, acting.cap.teamId));
}

async function handleForfeit(interaction: ButtonInteraction<"cached">, ctx: AppContext, matchId: number): Promise<void> {
  await interaction.deferReply(EPHEMERAL);
  const acting = await requireOpenMatch(interaction, ctx, matchId);
  if (!acting) return;
  if (rightsOf(acting.view, acting.cap.teamId).forfeitUsed >= FORFEIT_RIGHTS_PER_HALF) {
    return void (await interaction.editReply(msg.error(`Bu devrede ${FORFEIT_RIGHTS_PER_HALF} hükmen hakkını kullandın.`, "Hükmen hakkın bitti")));
  }
  if (!resolveForfeit(ctx.db, matchId, acting.cap.teamId, interaction.user.id, FORFEIT_SCORE)) {
    return void (await interaction.editReply(msg.info("Bu maç az önce karara bağlandı", statusLine(loadMatchView(ctx, matchId) ?? acting.view))));
  }
  const view = loadMatchView(ctx, matchId)!;
  const me = teamOf(view, acting.cap.teamId);
  const opp = opponentOf(view, acting.cap.teamId);
  log.info("Hükmen verildi", { matchId, teamId: me.id, by: interaction.user.id });
  const warning = await postForfeitResult(ctx, interaction.guild, matchId);
  await closeProposalMessage(ctx, interaction.guild, view);
  await finishMatchThread(ctx, interaction.guild, matchId);
  await afterForfeit(ctx, interaction.guild, matchId, me.id);
  const done = ui.success("Hükmen verildi", `**${opp.name} ${FORFEIT_SCORE} - 0 ${me.name}** sonuç kanalına yazıldı.`);
  await interaction.editReply({ embeds: [withWarnings(done, warning ? [warning] : [])] });
  await audit(ctx, interaction.guild, {
    action: "Hükmen verildi (kaptan)",
    actorId: interaction.user.id,
    kind: "warning",
    lines: [`**Lig:** ${view.leagueName} · ${view.match.playRound}. hafta`, `**Maç:** ${view.home.name} - ${view.away.name} · hükmen veren: **${me.name}**`],
  });
}

// ---------------------------------------------------------------- Erteleme

async function handlePostponeAsk(interaction: ButtonInteraction<"cached">, ctx: AppContext, matchId: number): Promise<void> {
  const acting = await requireOpenMatch(interaction, ctx, matchId);
  if (!acting) return;
  if (!acting.view.canPostpone) {
    return void (await respond(interaction, msg.error(acting.view.isPostponed ? "Ertelenen maç tekrar ertelenemez." : "Son haftada erteleme yapılamaz.", "Ertelenemez")));
  }
  if (rightsOf(acting.view, acting.cap.teamId).postponeUsed >= POSTPONE_RIGHTS_PER_HALF) {
    return void (await respond(interaction, msg.error(`Bu devrede ${POSTPONE_RIGHTS_PER_HALF} erteleme hakkını kullandın.`, "Erteleme hakkın bitti")));
  }
  await respond(interaction, buildPostponeConfirm(acting.view, acting.cap.teamId));
}

async function handlePostpone(interaction: ButtonInteraction<"cached">, ctx: AppContext, matchId: number): Promise<void> {
  await interaction.deferReply(EPHEMERAL);
  const acting = await requireOpenMatch(interaction, ctx, matchId);
  if (!acting) return;
  if (!acting.view.canPostpone) return void (await interaction.editReply(msg.error("Bu maç ertelenemez.", "Ertelenemez")));
  if (rightsOf(acting.view, acting.cap.teamId).postponeUsed >= POSTPONE_RIGHTS_PER_HALF) {
    return void (await interaction.editReply(msg.error(`Bu devrede ${POSTPONE_RIGHTS_PER_HALF} erteleme hakkını kullandın.`, "Erteleme hakkın bitti")));
  }
  // Karşılıklı erteleme: önce rakibe sorulur; kabul / red / 1 saat cevapsız → ertelenir; hak her durumda talebi açandan düşer.
  const now = new Date();
  if (!requestPostpone(ctx.db, matchId, acting.cap.teamId, interaction.user.id, now)) {
    return void (await interaction.editReply(msg.info("Bu maç az önce değişti", statusLine(loadMatchView(ctx, matchId) ?? acting.view))));
  }
  const view = loadMatchView(ctx, matchId)!;
  const me = teamOf(view, acting.cap.teamId);
  const until = new Date(now.getTime() + POSTPONE_REQUEST_TTL_MS);
  log.info("Erteleme talebi açıldı", { matchId, teamId: me.id, by: interaction.user.id });
  const r = await sendToMatch(ctx, interaction.guild, view, await postponeRequestPayload(ctx, view, me.id, until));
  const done = ui.success("Erteleme talebi gönderildi", `**${opponentOf(view, me.id).name}** kaptanları ${time(until, TimestampStyles.ShortTime)}'e kadar Kabul/Red der. Kabul, red ya da cevapsızlık: her durumda maç sıradaki haftaya kayar ve erteleme hakkı senin takımından düşer.`);
  await interaction.editReply({ embeds: [withWarnings(done, r.warning ? [r.warning] : [])] });
}

/** Rakip kaptan erteleme talebine cevap verir. */
async function handlePostponeAnswer(interaction: ButtonInteraction<"cached">, ctx: AppContext, matchId: number, accept: boolean): Promise<void> {
  const cap = captainContext(ctx, interaction.guildId, interaction.user.id);
  if (!cap) return void (await respond(interaction, NOT_CAPTAIN));
  const view = loadMatchView(ctx, matchId);
  if (!view || view.scheduling.status !== "open" || view.scheduling.postponeRequestedBy === null) {
    return void (await respond(interaction, msg.info("Bekleyen erteleme talebi yok", view ? statusLine(view) : "Maç bulunamadı.")));
  }
  if (cap.teamId !== view.match.homeTeamId && cap.teamId !== view.match.awayTeamId) return void (await respond(interaction, msg.error("Bu maç senin takımının maçı değil.", "Yetki yok")));
  if (cap.teamId === view.scheduling.postponeRequestedBy) return void (await respond(interaction, msg.error("Talebi sen açtın; rakip kaptanlar cevaplamalı.", "Sıra rakipte")));
  await interaction.deferUpdate();
  const requester = teamOf(view, view.scheduling.postponeRequestedBy);
  if (accept) {
    if (!resolveMutualPostpone(ctx.db, matchId, interaction.user.id)) return void (await interaction.followUp({ ...msg.info("Talep az önce kapanmış"), ...EPHEMERAL }));
    const fresh = loadMatchView(ctx, matchId)!;
    log.info("Maç karşılıklı ertelendi", { matchId, requester: requester.id, acceptedBy: interaction.user.id, playRound: fresh.match.playRound });
    const w = await postDailyMatch(ctx, interaction.guild, fresh, { kind: "postponed", byTeamName: "iki takım (karşılıklı)" });
    if (w) log.warn("Günün maçları yazılamadı", { matchId, warning: w });
    await closeProposalMessage(ctx, interaction.guild, fresh);
    await interaction.message.edit(await postponeAnsweredPayload(ctx, fresh, requester.id, true)).catch(() => null);
    await finishMatchThread(ctx, interaction.guild, matchId);
    await audit(ctx, interaction.guild, { action: "Maç karşılıklı ertelendi", actorId: interaction.user.id, lines: [`**Lig:** ${fresh.leagueName} · ${fresh.match.round}. hafta → ${fresh.match.playRound}. hafta`, `**Maç:** ${fresh.home.name} - ${fresh.away.name} · talep: ${requester.name}`] });
    return;
  }
  const ok = await applyUnilateralPostpone(ctx, interaction.guild, matchId, requester.id, view.scheduling.postponeRequestedUser ?? "?", "rakip reddetti");
  if (!ok) return void (await interaction.followUp({ ...msg.info("Talep az önce kapanmış"), ...EPHEMERAL }));
  await interaction.message.edit(await postponeAnsweredPayload(ctx, view, requester.id, false)).catch(() => null);
  await audit(ctx, interaction.guild, { action: "Maç ertelendi (talep reddedildi, tek taraflı)", actorId: interaction.user.id, lines: [`**Maç:** ${view.home.name} - ${view.away.name} · erteleyen: **${requester.name}**`] });
}

// ---------------------------------------------------------------- Rakip gelmedi

async function requireNoShowCaptain(interaction: Replyable, ctx: AppContext, matchId: number): Promise<Acting | null> {
  const cap = captainContext(ctx, interaction.guildId, interaction.user.id);
  const view = cap ? loadMatchView(ctx, matchId) : null;
  let reject: Payload | null = null;
  if (!cap) reject = NOT_CAPTAIN;
  else if (!view) reject = msg.error("Maç bulunamadı.");
  else if (view.match.homeTeamId !== cap.teamId && view.match.awayTeamId !== cap.teamId) reject = msg.error("Bu maç senin takımının maçı değil.", "Yetki yok");
  else if (!noShowAvailable(view, new Date())) reject = msg.error(`Talep açılamaz: maç saati kesinleşmiş ve üzerinden ${NOSHOW_WAIT_MIN} dakika geçmiş olmalı; sonuç bildirilmiş ya da açık talep olmamalı.`, "Rakip gelmedi");
  if (reject || !cap || !view) {
    await respond(interaction, reject ?? NOT_CAPTAIN);
    return null;
  }
  return { cap, view };
}

async function handleNoShowButton(interaction: ButtonInteraction<"cached">, ctx: AppContext, matchId: number): Promise<void> {
  const acting = await requireNoShowCaptain(interaction, ctx, matchId);
  if (!acting) return;
  await interaction.showModal(buildNoShowModal(acting.view));
}

const MISSING_SCREENSHOT =
  "Oda ekran görüntüsü yüklenmemiş; talep için zorunlu. Formda dosya alanını görmüyorsan Discord uygulamanı güncelle ya da bilgisayardan / tarayıcıdan gönder.";

/** Formdaki oda ekran görüntüsü; alan hiç gelmediyse (dosya alanını göstermeyen eski uygulama) ya da boşsa null. */
function uploadedScreenshot(interaction: ModalSubmitInteraction<"cached">) {
  try {
    return interaction.fields.getUploadedFiles(SAAT_FIELDS.screenshot)?.first() ?? null;
  } catch {
    return null;
  }
}

async function handleNoShowForm(interaction: ModalSubmitInteraction<"cached">, ctx: AppContext, matchId: number): Promise<void> {
  await interaction.deferReply(EPHEMERAL);
  const acting = await requireNoShowCaptain(interaction, ctx, matchId);
  if (!acting) return;
  const fail = (text: string) => interaction.editReply(msg.error(text, "Talep açılamadı"));
  const shot = uploadedScreenshot(interaction);
  if (!shot) return void (await fail(MISSING_SCREENSHOT));
  if (!isImageType(shot.contentType)) return void (await fail("Oda ekran görüntüsü (resim) zorunlu."));
  const note = interaction.fields.getTextInputValue(SAAT_FIELDS.note).trim() || null;
  let saved;
  try {
    saved = await saveUploadFromUrl(ctx.config.dataDir, `noshow/${matchId}`, `oda-${Date.now()}.${mediaExtension(shot.contentType, shot.name)}`, shot.url, MEDIA_MAX_BYTES);
  } catch (err) {
    if (err instanceof UploadError) return void (await fail(err.message));
    throw err;
  }
  let claim;
  try {
    claim = createClaim(ctx.db, { matchId, leagueId: acting.view.match.leagueId, claimantTeamId: acting.cap.teamId, claimedBy: interaction.user.id, screenshotPath: saved.relativePath, note });
  } catch (err) {
    if (err instanceof NoShowExistsError) return void (await fail(err.message));
    throw err;
  }
  const view = loadMatchView(ctx, matchId)!;
  log.info("Rakip gelmedi talebi açıldı", { claimId: claim.id, matchId, teamId: acting.cap.teamId, by: interaction.user.id });
  const payload = await noShowPayload(ctx, view, claim);
  const r = await sendToMatch(ctx, interaction.guild, view, { ...payload, files: [...payload.files, new AttachmentBuilder(uploadAbsolutePath(ctx.config.dataDir, saved.relativePath))] });
  if (r.message) setClaimMessage(ctx.db, claim.id, r.message.id);
  const opp = opponentOf(view, acting.cap.teamId);
  const done = ui.success("Talep açıldı", `**${opp.name}** kaptanları etiketlendi; yetkili ekran görüntüsüne bakıp karar verir. Onaylanırsa **${opp.name}** hükmen kaybeder (${FORFEIT_SCORE}-0).`);
  await interaction.editReply({ embeds: [withWarnings(done, r.warning ? [r.warning] : [])] });
  await audit(ctx, interaction.guild, { action: "Rakip gelmedi talebi", actorId: interaction.user.id, kind: "warning", lines: [`**Lig:** ${view.leagueName} · ${view.match.playRound}. hafta`, `**Maç:** ${view.home.name} - ${view.away.name} · talep eden: **${teamOf(view, acting.cap.teamId).name}** (talep #${claim.id})`] });
}

async function editClaimMessage(interaction: ButtonInteraction<"cached">, ctx: AppContext, claimId: number): Promise<void> {
  const claim = findClaimById(ctx.db, claimId);
  const view = claim ? loadMatchView(ctx, claim.matchId) : null;
  if (!claim || !view) return;
  try {
    // Kart görseli değişir, oda ekran görüntüsü (kanıt) ekte kalır.
    const payload = await noShowPayload(ctx, view, claim);
    const cardNames = new Set(payload.files.map((f) => f.name));
    const keep = [...interaction.message.attachments.values()].filter((a) => !cardNames.has(a.name));
    await interaction.message.edit({ content: payload.content, embeds: payload.embeds, components: payload.components, files: payload.files, attachments: keep });
  } catch (err) {
    log.warn("Rakip gelmedi kartı güncellenemedi", { err, claimId });
  }
}

async function handleNoShowContest(interaction: ButtonInteraction<"cached">, ctx: AppContext, claimId: number): Promise<void> {
  const cap = captainContext(ctx, interaction.guildId, interaction.user.id);
  if (!cap) return void (await respond(interaction, NOT_CAPTAIN));
  const claim = findClaimById(ctx.db, claimId);
  const view = claim ? loadMatchView(ctx, claim.matchId) : null;
  if (!claim || !view || claim.status !== "open") return void (await respond(interaction, msg.info("Bu talep kapanmış")));
  if (cap.teamId === claim.claimantTeamId || (cap.teamId !== view.match.homeTeamId && cap.teamId !== view.match.awayTeamId)) {
    return void (await respond(interaction, msg.error("Bu buton rakip takımın kaptanları içindir.", "Yetki yok")));
  }
  await interaction.deferUpdate();
  if (!contestClaim(ctx.db, claimId, interaction.user.id)) return void (await interaction.followUp({ ...msg.info("Zaten itiraz edilmiş"), ...EPHEMERAL }));
  log.info("Rakip gelmedi talebine itiraz", { claimId, by: interaction.user.id });
  await editClaimMessage(interaction, ctx, claimId);
  await interaction.followUp({ ...msg.success("Kaydedildi", "\"Geldik / İtiraz\" notu düşüldü; yetkili iki tarafın kanıtına bakıp karar verir. Kanıtını (oda ekran görüntüsü) bu konuya yazabilirsin."), ...EPHEMERAL });
}

async function handleNoShowDecision(interaction: ButtonInteraction<"cached">, ctx: AppContext, claimId: number, approve: boolean): Promise<void> {
  const settings = getGuildSettings(ctx.db, interaction.guildId);
  if (!isStaff(interaction.member, settings)) return void (await respond(interaction, msg.error("Bu işlem yetkililer içindir.", "Yetki yok")));
  const claim = findClaimById(ctx.db, claimId);
  const view = claim ? loadMatchView(ctx, claim.matchId) : null;
  if (!claim || !view || claim.status !== "open") return void (await respond(interaction, msg.info("Bu talep kapanmış")));
  await interaction.deferUpdate();
  const loser = opponentOf(view, claim.claimantTeamId);
  if (approve) {
    if (view.match.status !== "scheduled") {
      decideClaim(ctx.db, claimId, interaction.user.id, "rejected");
      await editClaimMessage(interaction, ctx, claimId);
      return void (await interaction.followUp({ ...msg.info("Maç bu arada başka yoldan sonuçlanmış; talep kapatıldı"), ...EPHEMERAL }));
    }
    // Sonuç bildirilmişse (rakip geç geldi, oynandı) hükmen yazılmaz; bildirim onaylanınca hükmenin üzerine yazardı.
    if (findReportByMatch(ctx.db, claim.matchId)) {
      return void (await interaction.followUp({ ...msg.error("Bu maç için sonuç bildirimi var; önce bildirimi değerlendirin ya da talebi reddedin.", "Hükmen yazılamadı"), ...EPHEMERAL }));
    }
    // Saat ayarlaması 'agreed/auto' durumunda; hükmen için maç durumu üzerinden gidilir.
    ctx.db.prepare("UPDATE match_scheduling SET status = 'open' WHERE match_id = ? AND status IN ('agreed', 'auto')").run(claim.matchId);
    if (!resolveForfeit(ctx.db, claim.matchId, loser.id, null, FORFEIT_SCORE)) return void (await interaction.followUp({ ...msg.info("Maç az önce değişti"), ...EPHEMERAL }));
    decideClaim(ctx.db, claimId, interaction.user.id, "approved");
    log.info("Rakip gelmedi: hükmen onaylandı", { claimId, matchId: claim.matchId, loserTeamId: loser.id, by: interaction.user.id });
    const warning = await postForfeitResult(ctx, interaction.guild, claim.matchId);
    await editClaimMessage(interaction, ctx, claimId);
    await finishMatchThread(ctx, interaction.guild, claim.matchId);
    await afterForfeit(ctx, interaction.guild, claim.matchId, loser.id);
    await interaction.followUp({ embeds: [withWarnings(ui.success("Hükmen yazıldı", `**${teamOf(view, claim.claimantTeamId).name} ${FORFEIT_SCORE} - 0 ${loser.name}**`), warning ? [warning] : [])], ...EPHEMERAL });
    await audit(ctx, interaction.guild, { action: "Rakip gelmedi: hükmen onaylandı", actorId: interaction.user.id, kind: "warning", lines: [`**Maç:** ${view.home.name} - ${view.away.name} · hükmen kaybeden: **${loser.name}** (talep #${claimId})`] });
    return;
  }
  decideClaim(ctx.db, claimId, interaction.user.id, "rejected");
  log.info("Rakip gelmedi: talep reddedildi", { claimId, by: interaction.user.id });
  await editClaimMessage(interaction, ctx, claimId);
  // Talep açıkken 02:00 geçtiyse maç 0-0 yazılmamıştı; haftası bittiyse şimdi aynı kuralla kapanır.
  const league = findLeagueById(ctx.db, view.match.leagueId);
  const late = league ? await applyLateResultDeadline(ctx, interaction.guild, league, view.match) : null;
  const lateLine = `Maçın ${league?.cupId != null ? "kupa günü" : "haftası"} bitmişti; maç 02:00 kuralıyla 0-0 kapandı (sonuç bildirilmedi, puansız).`;
  const text = late?.closed ? lateLine : view.reportExists ? "Maç normal devam eder; sonuç zaten bildirilmiş." : "Maç normal devam eder; sonuç bildirilebilir.";
  await interaction.followUp({ embeds: [withWarnings(ui.success("Talep reddedildi", text), late?.warning ? [late.warning] : [])], ...EPHEMERAL });
  await audit(ctx, interaction.guild, {
    action: "Rakip gelmedi: talep reddedildi",
    actorId: interaction.user.id,
    lines: [`**Maç:** ${view.home.name} - ${view.away.name} (talep #${claimId})`, ...(late?.closed ? [lateLine] : [])],
  });
}

// ---------------------------------------------------------------- Yetkili: hükmen / erteleme geri alma

async function handleUndoForfeit(interaction: ButtonInteraction<"cached">, ctx: AppContext, matchId: number): Promise<void> {
  const settings = getGuildSettings(ctx.db, interaction.guildId);
  if (!isStaff(interaction.member, settings)) return void (await respond(interaction, msg.error("Bu işlem yetkililer içindir.", "Yetki yok")));
  const view = loadMatchView(ctx, matchId);
  const league = view ? findLeagueById(ctx.db, view.match.leagueId) : null;
  if (!view || !league) return void (await respond(interaction, msg.error("Maç bulunamadı.")));
  if (view.scheduling.status !== "forfeit" || view.match.status !== "forfeit") return void (await respond(interaction, msg.info("Bu maç hükmenle bitmemiş.", statusLine(view))));
  // Haftası (kupa günü) bitmiş maç geri açılırsa onu kapatacak bir adım kalmaz (bildirim yalnızca açık haftada, 02:00 yalnızca o haftayı kapatır).
  if (roundClosed(league, view.scheduling.playRound)) {
    return void (await respond(interaction, msg.error(`Maçın ${league.cupId !== null ? "kupa günü" : "haftası"} kapandı; hükmen artık geri alınamaz.`, "Geri alınamaz")));
  }
  if (cupStageClosed(ctx.db, matchId)) return void (await respond(interaction, msg.error("Kupanın bu aşaması kapandı (sonraki tur açıldı ya da kupa bitti); hükmen artık geri alınamaz.", "Kilitli")));
  const weekOpen = league.status === "active" && league.lastPostedRound === view.scheduling.playRound && Date.now() < new Date(view.scheduling.deadlineAt).getTime();
  await interaction.deferUpdate();
  if (!undoForfeit(ctx.db, matchId, weekOpen)) return void (await interaction.followUp({ ...msg.info("Hükmen az önce geri alınmış"), ...EPHEMERAL }));
  log.info("Hükmen geri alındı", { matchId, by: interaction.user.id, weekOpen });
  await deleteForfeitResult(ctx, interaction.guild, league.id, view.scheduling.resultMessageId);
  await refreshLiveStandings(ctx, interaction.guild, league.id);
  const fresh = loadMatchView(ctx, matchId)!;
  await interaction.message.edit({ components: [] }).catch(() => null);
  await closeMatchThread(ctx, interaction.guild, fresh, false);
  await interaction.followUp({ ...msg.success("Hükmen geri alındı", weekOpen ? "Maç yeniden oynanmamış sayıldı; saat ayarlaması yeniden açık, hak iade edildi." : "Maç yeniden oynanmamış sayıldı (saat ayarlama süresi geçmişti). Kaptanlar sonucu 01:59'a kadar bildirebilir, gerekirse yetkili konudaki Saat Ata ile saat belirler; bildirilmezse 02:00'de 0-0 kapanır. Hak iade edildi."), ...EPHEMERAL });
  await audit(ctx, interaction.guild, { action: "Hükmen geri alındı", actorId: interaction.user.id, kind: "warning", lines: [`**Lig:** ${league.name} · ${view.match.playRound}. hafta`, `**Maç:** ${view.home.name} - ${view.away.name}`] });
}

async function handleUndoPostpone(interaction: ButtonInteraction<"cached">, ctx: AppContext, matchId: number): Promise<void> {
  const settings = getGuildSettings(ctx.db, interaction.guildId);
  if (!isStaff(interaction.member, settings)) return void (await respond(interaction, msg.error("Bu işlem yetkililer içindir.", "Yetki yok")));
  const view = loadMatchView(ctx, matchId);
  const league = view ? findLeagueById(ctx.db, view.match.leagueId) : null;
  if (!view || !league) return void (await respond(interaction, msg.error("Maç bulunamadı.")));
  if (view.scheduling.status !== "postponed") return void (await respond(interaction, msg.info("Bu maç ertelenmiş değil.", statusLine(view))));
  if (league.lastPostedRound !== view.match.round) return void (await respond(interaction, msg.error("Maçın asıl haftası kapandı; erteleme artık geri alınamaz.", "Geri alınamaz")));
  const weekOpen = Date.now() < new Date(view.scheduling.deadlineAt).getTime();
  await interaction.deferUpdate();
  if (!undoPostpone(ctx.db, matchId, weekOpen)) return void (await interaction.followUp({ ...msg.info("Erteleme az önce geri alınmış"), ...EPHEMERAL }));
  log.info("Erteleme geri alındı", { matchId, by: interaction.user.id, weekOpen });
  const fresh = loadMatchView(ctx, matchId)!;
  await interaction.message.edit({ components: [] }).catch(() => null);
  await closeMatchThread(ctx, interaction.guild, fresh, false);
  await interaction.followUp({ ...msg.success("Erteleme geri alındı", weekOpen ? "Maç bu haftaya döndü; saat ayarlaması yeniden açık, hak iade edildi." : "Maç bu haftaya döndü (saat süresi dolmuş); hak iade edildi."), ...EPHEMERAL });
  await audit(ctx, interaction.guild, { action: "Erteleme geri alındı", actorId: interaction.user.id, kind: "warning", lines: [`**Lig:** ${league.name} · ${view.match.round}. hafta`, `**Maç:** ${view.home.name} - ${view.away.name}`] });
}

// ---------------------------------------------------------------- Yetkili: Saat Ata (TYL kural 2.1)

/** Yetkili saat atayabilir mi: bu haftanın (ligin son paylaşılan haftası) oynanmamış, hükmen/ertelenmiş olmayan ve sonucu bildirilmemiş maçı. */
async function requireStaffTimeMatch(interaction: Replyable, ctx: AppContext, matchId: number): Promise<MatchView | null> {
  const settings = getGuildSettings(ctx.db, interaction.guildId);
  const view = loadMatchView(ctx, matchId);
  const league = view ? findLeagueById(ctx.db, view.match.leagueId) : null;
  let reject: Payload | null = null;
  if (!isStaff(interaction.member, settings)) reject = msg.error("Bu işlem yetkililer içindir.", "Yetki yok");
  else if (!view || !league) reject = msg.error("Maç bulunamadı.");
  else if (league.status !== "active" || league.lastPostedRound !== view.scheduling.playRound) reject = msg.error("Bu maçın haftası kapalı; saat atanamaz.", "Hafta kapalı");
  else if (view.match.status !== "scheduled") reject = msg.info("Bu maç sonuçlanmış", statusLine(view));
  else if (view.scheduling.status === "forfeit" || view.scheduling.status === "postponed") reject = msg.info("Bu maça saat atanamaz", `${statusLine(view)}\nÖnce konudaki **Geri Al** butonunu kullan.`);
  else if (view.reportExists) reject = msg.info("Sonuç bildirilmiş", "Bu maç için sonuç bildirimi var; saat atamak gerekmiyor.");
  if (reject || !view) {
    await respond(interaction, reject ?? msg.error("Maç bulunamadı."));
    return null;
  }
  return view;
}

async function handleStaffTimeButton(interaction: ButtonInteraction<"cached">, ctx: AppContext, matchId: number): Promise<void> {
  const view = await requireStaffTimeMatch(interaction, ctx, matchId);
  if (!view) return;
  await interaction.showModal(buildStaffTimeModal(view));
}

async function handleStaffTimeForm(interaction: ModalSubmitInteraction<"cached">, ctx: AppContext, matchId: number): Promise<void> {
  const timeMin = parseTimeOption(interaction.fields.getStringSelectValues(SAAT_FIELDS.time)[0]);
  if (timeMin === null) return void (await respond(interaction, msg.error("Saat seçilmedi.")));
  await interaction.deferReply(EPHEMERAL);
  const view = await requireStaffTimeMatch(interaction, ctx, matchId);
  if (!view) return;
  const r = await applyStaffTime(ctx, interaction.guild, matchId, timeMin, interaction.user.id);
  if (!r.ok) return void (await respond(interaction, msg.info("Saat atanamadı", "Maçın durumu az önce değişti; konuyu yenile.")));
  const league = findLeagueById(ctx.db, view.match.leagueId);
  await respond(interaction, { embeds: [withWarnings(ui.success("Saat atandı", `**${view.home.name} - ${view.away.name}** maç saati **${formatTime(timeMin)}** olarak belirlendi; günün maçlarına yazıldı, iki takım da bu saate uyar.`), r.warning ? [r.warning] : [])] });
  await audit(ctx, interaction.guild, {
    action: "Maç saati yetkili tarafından atandı",
    actorId: interaction.user.id,
    kind: "warning",
    lines: [`**Lig:** ${league?.name ?? "?"} · ${view.match.playRound}. hafta`, `**Maç:** ${view.home.name} - ${view.away.name}`, `**Saat:** ${formatTime(timeMin)} (önceki durum: ${statusLine(view)})`],
  });
}
