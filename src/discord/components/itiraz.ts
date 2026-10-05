// İtiraz akışı: onaylı sonuca kaptan (C1/C2), haftası kapanana kadar kanıtla itiraz açar → onay kanalında "İtiraz #N · A vs B" thread'i
// (iki takımın kaptanları + yetkili rolü etiketlenir) → yetkili "Kabul: Onayı Geri Al" (mevcut geri alma; skor düzeltilip yeniden onaylanır)
// ya da "İtirazı Reddet". Açık itiraz varken maç puan tablosu mesajlarında "itirazlı" dipnotuyla görünür.
// customId'ler: itiraz:ac:<bildirim> | itiraz:form:<bildirim> | itiraz:red:<itiraz> | itiraz:geri:<itiraz>

import { AttachmentBuilder, ChannelType, ThreadAutoArchiveDuration, type ActionRowBuilder, type ButtonBuilder, type ButtonInteraction, type EmbedBuilder, type Guild, type MessageComponentInteraction, type ModalSubmitInteraction, type SendableChannels } from "discord.js";
import { DisputeExistsError, createDispute, decideDispute, deleteOpenDispute, findDisputeById, setDisputeThread, type Dispute } from "../../db/disputes.ts";
import { findLeagueById, type League } from "../../db/leagues.ts";
import { findMatchById } from "../../db/matches.ts";
import { findReportById, revokeApproval, type MatchReport } from "../../db/reports.ts";
import { getGuildSettings } from "../../db/settings.ts";
import { refreshLiveStandings } from "../../lig/live.ts";
import { log } from "../../logger.ts";
import { DISPUTE_EVIDENCE_MAX, DISPUTE_KINDS, ITIRAZ_FIELDS, ITIRAZ_IDS, buildDisputeButtons, buildDisputeEmbed, buildDisputeModal, disputeContent, type DisputeView } from "../../mac/dispute.ts";
import { MEDIA_MAX_BYTES, isImageType, isVideoType, mediaExtension } from "../../mac/validation.ts";
import { UploadError, saveUploadFromUrl, uploadAbsolutePath } from "../../storage/uploads.ts";
import { cupStageClosed } from "../../kupa/state.ts";
import { audit } from "../audit.ts";
import { captainContext, teamRef } from "../captain.ts";
import { isStaff } from "../permissions.ts";
import { FILE_FIELD_HINT, refreshReviewCard, uploadedFiles } from "./mac.ts";
import type { AppContext, ComponentHandler } from "../types.ts";
import { EPHEMERAL, msg, ui } from "../ui.ts";

type Replyable = MessageComponentInteraction<"cached"> | ModalSubmitInteraction<"cached">;
type Payload = { embeds: EmbedBuilder[]; components?: ActionRowBuilder<ButtonBuilder>[] };

const NOT_CAPTAIN = msg.error("İtirazı yalnızca takım kaptanları (C1/C2) açabilir.", "Kaptan değilsin");
const NO_PERMISSION = msg.error("Bu işlem için yetkin yok.", "Yetki yok");

async function respond(interaction: Replyable, payload: Payload): Promise<void> {
  if (interaction.deferred || interaction.replied) await interaction.editReply(payload);
  else await interaction.reply({ ...payload, ...EPHEMERAL });
}

export const itirazHandler: ComponentHandler = {
  prefix: "itiraz",
  async execute(interaction, ctx) {
    const [, action, a1] = interaction.customId.split(":");
    const n1 = a1 ? Number.parseInt(a1, 10) : Number.NaN;
    if (action === "ac" && interaction.isButton() && Number.isInteger(n1)) return handleOpen(interaction, ctx, n1);
    if (action === "form" && interaction.isModalSubmit() && Number.isInteger(n1)) return handleForm(interaction, ctx, n1);
    if (action === "red" && interaction.isButton() && Number.isInteger(n1)) return handleDecision(interaction, ctx, n1, "rejected");
    if (action === "geri" && interaction.isButton() && Number.isInteger(n1)) return handleDecision(interaction, ctx, n1, "resolved");
    log.warn("Geçersiz itiraz customId", { customId: interaction.customId, userId: interaction.user.id });
    await respond(interaction, msg.error("Bu buton geçerli değil."));
  },
};

/** İtiraz açılabilir mi: kaptan, onaylı bildirim, maç kendi maçı, haftası kapanmamış, açık itiraz yok. */
async function requireDisputable(interaction: Replyable, ctx: AppContext, reportId: number): Promise<{ report: MatchReport; league: League; teamId: number } | null> {
  const cap = captainContext(ctx, interaction.guildId, interaction.user.id);
  const report = findReportById(ctx.db, reportId);
  const league = report ? findLeagueById(ctx.db, report.leagueId) : null;
  let reject: Payload | null = null;
  if (!cap) reject = NOT_CAPTAIN;
  else if (!report || !league) reject = msg.error("Bildirim bulunamadı.");
  else if (report.status !== "approved") reject = msg.info("Bu sonuç henüz onaylanmadı", "İtiraz onaylı sonuca açılır; onay öncesi Skor Yanlış ile görüşünü bildir.");
  else if (cap.teamId !== report.homeTeamId && cap.teamId !== report.awayTeamId) reject = msg.error("Bu maç senin takımının maçı değil.", "Yetki yok");
  else if (league.status !== "active" || league.lastPostedRound !== report.round) reject = msg.error("Bu maçın itiraz süresi doldu (haftası kapandı).", "Süre doldu");
  else if (cupStageClosed(ctx.db, report.matchId)) reject = msg.error("Bu maçın itiraz süresi doldu (kupada sonraki tur açıldı).", "Süre doldu");
  if (reject || !cap || !report || !league) {
    await respond(interaction, reject ?? NOT_CAPTAIN);
    return null;
  }
  return { report, league, teamId: cap.teamId };
}

async function handleOpen(interaction: ButtonInteraction<"cached">, ctx: AppContext, reportId: number): Promise<void> {
  const r = await requireDisputable(interaction, ctx, reportId);
  if (!r) return;
  await interaction.showModal(buildDisputeModal(r.report, teamRef(ctx, r.report.homeTeamId), teamRef(ctx, r.report.awayTeamId)));
}

function disputeView(ctx: AppContext, dispute: Dispute, report: MatchReport, league: League): DisputeView {
  return { dispute, report, leagueName: league.name, home: teamRef(ctx, report.homeTeamId), away: teamRef(ctx, report.awayTeamId), openerTeam: teamRef(ctx, dispute.teamId) };
}

async function handleForm(interaction: ModalSubmitInteraction<"cached">, ctx: AppContext, reportId: number): Promise<void> {
  await interaction.deferReply(EPHEMERAL);
  const r = await requireDisputable(interaction, ctx, reportId);
  if (!r) return;
  const fail = (text: string) => interaction.editReply(msg.error(text, "İtiraz açılamadı"));
  const kind = interaction.fields.getStringSelectValues(ITIRAZ_FIELDS.kind)[0] ?? "";
  if (!(kind in DISPUTE_KINDS)) return void (await fail("İtiraz türü seçilmedi."));
  const description = interaction.fields.getTextInputValue(ITIRAZ_FIELDS.description).trim();
  const files = uploadedFiles(interaction, ITIRAZ_FIELDS.evidence);
  if (files.length === 0 || files.length > DISPUTE_EVIDENCE_MAX) return void (await fail(`1-${DISPUTE_EVIDENCE_MAX} kanıt dosyası gerekli. ${FILE_FIELD_HINT}`));
  if (!files.every((a) => isImageType(a.contentType) || isVideoType(a.contentType))) return void (await fail("Kanıt resim ya da video olmalı."));
  const settings = getGuildSettings(ctx.db, interaction.guildId);
  if (!r.league.resultReviewChannelId) return void (await fail("Ligin maç sonuç onay kanalı ayarlı değil (lig kartı → Kanallar)."));

  const paths: string[] = [];
  const stamp = Date.now();
  try {
    for (const [i, a] of files.entries()) {
      const saved = await saveUploadFromUrl(ctx.config.dataDir, `disputes/${reportId}`, `kanit-${i + 1}-${stamp}.${mediaExtension(a.contentType, a.name)}`, a.url, MEDIA_MAX_BYTES);
      paths.push(saved.relativePath);
    }
  } catch (err) {
    if (err instanceof UploadError) return void (await fail(err.message));
    throw err;
  }

  let dispute: Dispute;
  try {
    dispute = createDispute(ctx.db, { reportId, matchId: r.report.matchId, leagueId: r.league.id, teamId: r.teamId, openedBy: interaction.user.id, kind, description, mediaPaths: paths });
  } catch (err) {
    if (err instanceof DisputeExistsError) return void (await fail(err.message));
    throw err;
  }
  log.info("İtiraz açıldı", { disputeId: dispute.id, reportId, teamId: r.teamId, kind, by: interaction.user.id });

  const view = disputeView(ctx, dispute, r.report, r.league);
  const threadWarning = await openDisputeThread(ctx, interaction.guild, r.league.resultReviewChannelId, settings.staffRoleId, view, paths);
  await refreshLiveStandings(ctx, interaction.guild, r.league.id);
  await interaction.editReply({
    embeds: [disputeOpenedEmbed(ctx, dispute.id, threadWarning)],
  });
  if (!findDisputeById(ctx.db, dispute.id)) return; // kart gönderilemedi, itiraz silindi
  await audit(ctx, interaction.guild, {
    action: "İtiraz açıldı",
    actorId: interaction.user.id,
    kind: "warning",
    lines: [`**Lig:** ${r.league.name} · ${r.report.round}. hafta`, `**Maç:** ${view.home.name} ${r.report.homeScore} - ${r.report.awayScore} ${view.away.name} · itiraz #${dispute.id} (${DISPUTE_KINDS[kind]})`, `**İtiraz eden:** ${view.openerTeam.name}`],
  });
}

/** Kaptana cevap: itiraz açıldı (varsa uyarıyla) ya da kartı gönderilemediği için silindi. */
function disputeOpenedEmbed(ctx: AppContext, disputeId: number, warning: string | null): EmbedBuilder {
  if (!findDisputeById(ctx.db, disputeId)) return ui.error("İtiraz açılamadı", warning ?? "İtiraz kaydedilemedi.");
  return ui.success(`İtiraz #${disputeId} açıldı`, `Onay kanalında itiraz açıldı; iki takımın kaptanları ve yetkililer etiketlendi. Yetkili karar verene kadar maç puan tablosunda **itirazlı** görünür.${warning ? `\n⚠️ ${warning}` : ""}`);
}

/**
 * Onay kanalında thread açar, kanıtları ve karar butonlarını koyar. Dosyalar gönderilemezse (sunucunun yükleme sınırı) kart dosyasız
 * gider; thread açılamazsa kart doğrudan onay kanalına gider. Kart hiçbir yere gidemezse itiraz silinir: karar butonu olmayan itiraz
 * açık kalıp sonucu ve lig kapanışını kilitlemesin. Uyarı metni döner (sorun yoksa null).
 */
async function openDisputeThread(ctx: AppContext, guild: Guild, channelId: string, staffRoleId: string | null, view: DisputeView, paths: readonly string[]): Promise<string | null> {
  const disputeId = view.dispute.id;
  const card = { content: disputeContent(view, staffRoleId), embeds: [buildDisputeEmbed(view)], components: buildDisputeButtons(view.dispute) };
  const files = paths.map((p) => new AttachmentBuilder(uploadAbsolutePath(ctx.config.dataDir, p)));
  /** Önce dosyalarla, olmazsa dosyasız gönderir (o da olmazsa hata fırlatır); dosyasız gittiyse uyarı döner. */
  const sendCard = async (target: SendableChannels): Promise<string | null> => {
    try {
      await target.send({ ...card, files: files.slice(0, 10) });
      return null;
    } catch (err) {
      log.warn("İtiraz kartı dosyalarla gönderilemedi; dosyasız gönderiliyor", { err, disputeId });
      await target.send({ ...card, content: `${card.content}\n⚠️ Kanıt dosyaları gönderilemedi (büyük olabilir); bot diskinde: \`uploads/disputes/${view.report.id}\`` });
      return "Kanıt dosyaları Discord'a yüklenemedi (büyük olabilir); itiraz kartı dosyasız gönderildi, dosyalar botta saklı.";
    }
  };

  const channel = await guild.channels.fetch(channelId).catch((err: unknown) => {
    log.error("İtiraz: onay kanalı alınamadı", { err, disputeId });
    return null;
  });
  if (channel?.type === ChannelType.GuildText) {
    try {
      const thread = await channel.threads.create({
        name: `İtiraz #${disputeId} · ${view.home.name} vs ${view.away.name}`.slice(0, 100),
        autoArchiveDuration: ThreadAutoArchiveDuration.ThreeDays,
        reason: `İtiraz #${disputeId}`,
      });
      setDisputeThread(ctx.db, disputeId, thread.id);
      return await sendCard(thread);
    } catch (err) {
      log.error("İtiraz konusu açılamadı; kart onay kanalına gönderiliyor", { err, disputeId });
    }
  }
  if (channel?.isTextBased() && channel.isSendable()) {
    try {
      const fileWarning = await sendCard(channel);
      return ["İtiraz konusu (thread) açılamadı ya da konuya yazılamadı; kart doğrudan onay kanalına gönderildi (yetkililer kanal izinlerini kontrol etsin: konu oluşturma, konularda mesaj gönderme).", fileWarning].filter(Boolean).join(" ");
    } catch (err) {
      log.error("İtiraz kartı onay kanalına da gönderilemedi", { err, disputeId });
    }
  }
  deleteOpenDispute(ctx.db, disputeId);
  log.warn("İtiraz kartı gönderilemedi; itiraz silindi", { disputeId, reportId: view.report.id });
  return "İtiraz kartı onay kanalına gönderilemediği için itirazın kaydedilmedi. Yetkililere haber ver (onay kanalının izinleri), sonra yeniden dene.";
}

async function handleDecision(interaction: ButtonInteraction<"cached">, ctx: AppContext, disputeId: number, status: "rejected" | "resolved"): Promise<void> {
  const settings = getGuildSettings(ctx.db, interaction.guildId);
  if (!isStaff(interaction.member, settings)) return void (await respond(interaction, NO_PERMISSION));
  const dispute = findDisputeById(ctx.db, disputeId);
  if (!dispute) return void (await respond(interaction, msg.error("İtiraz bulunamadı.")));
  if (dispute.status !== "open") return void (await respond(interaction, msg.info("Bu itiraz zaten karara bağlandı")));
  const report = findReportById(ctx.db, dispute.reportId);
  const league = report ? findLeagueById(ctx.db, report.leagueId) : null;
  if (!report || !league) return void (await respond(interaction, msg.error("Bildirim bulunamadı.")));

  await interaction.deferUpdate();
  // Cevap beklenirken başka yetkili karar vermiş olabilir: onay geri alınmadan önce yeniden bak (buradan karara kadar araya iş girmez).
  if (findDisputeById(ctx.db, disputeId)?.status !== "open") return void (await interaction.followUp({ ...msg.info("Bu itiraz az önce karara bağlandı"), ...EPHEMERAL }));
  let decision: string;
  if (status === "resolved") {
    const match = findMatchById(ctx.db, report.matchId);
    if (report.status === "approved" && match?.status === "played") {
      if (cupStageClosed(ctx.db, report.matchId)) {
        return void (await interaction.followUp({ ...msg.error("Kupanın bu aşaması kapandı (sonraki tur açıldı ya da kupa bitti); sonuç artık değiştirilemez. İtirazı ancak reddedebilirsiniz.", "Kilitli"), ...EPHEMERAL }));
      }
      if (!revokeApproval(ctx.db, report.id)) return void (await interaction.followUp({ ...msg.info("Onay az önce geri alınmış"), ...EPHEMERAL }));
      decision = "İtiraz kabul edildi; onay geri alındı. Yetkili skoru düzeltip yeniden onaylayacak.";
    } else {
      decision = "İtiraz kabul edildi (sonuç zaten onay bekliyordu).";
    }
  } else {
    decision = "İtiraz reddedildi; sonuç geçerli.";
  }
  if (!decideDispute(ctx.db, disputeId, interaction.user.id, status, decision)) return void (await interaction.followUp({ ...msg.info("Bu itiraz az önce karara bağlandı"), ...EPHEMERAL }));
  log.info("İtiraz karara bağlandı", { disputeId, status, by: interaction.user.id });

  const fresh = findDisputeById(ctx.db, disputeId)!;
  const view = disputeView(ctx, fresh, findReportById(ctx.db, report.id) ?? report, league);
  try {
    await interaction.message.edit({ embeds: [buildDisputeEmbed(view)], components: [] });
    const captains = [...view.home.captainIds, ...view.away.captainIds].map((id) => `<@${id}>`).join(" ");
    await interaction.message.channel.send(`${captains} — **Karar:** ${decision}`);
    if (interaction.message.channel.isThread() && status === "rejected") await interaction.message.channel.setArchived(true).catch(() => null);
  } catch (err) {
    log.warn("İtiraz kartı güncellenemedi", { err, disputeId });
  }
  await refreshLiveStandings(ctx, interaction.guild, league.id);
  // Onay kanalındaki sonuç kartı da güncel kalsın (itirazlı işareti, Onayı Geri Al / İtiraz Et butonları).
  await refreshReviewCard(ctx, interaction.guild, report.id);
  await interaction.followUp({ ...msg.success(status === "rejected" ? "İtiraz reddedildi" : "İtiraz kabul edildi", decision), ...EPHEMERAL });
  await audit(ctx, interaction.guild, {
    action: status === "rejected" ? "İtiraz reddedildi" : "İtiraz kabul edildi",
    actorId: interaction.user.id,
    kind: status === "rejected" ? "info" : "warning",
    lines: [`**Lig:** ${league.name} · ${report.round}. hafta`, `**Maç:** ${view.home.name} ${report.homeScore} - ${report.awayScore} ${view.away.name} · itiraz #${disputeId}`, `**Karar:** ${decision}`],
  });
}
