// ELO ve Ranked buton ve form işleyicileri (prefix "elo"; iki sistem ayrıdır, ceza/kurulum/sıfırlama sistem parametresi alır).
// Kuyruk ve lobi işlemleri kayıtlı (onaylı) oyuncular içindir; sonuç onay/itiraz maçtaki oyuncular, kesinleştirme/iptal/ceza/sıfırlama
// yetkililer içindir. Bütün cevaplar kişiye özel.
// Ayrıntılı akış: src/elo/flow.ts; görünümler: src/elo/view.ts; kurallar: src/elo/rating.ts.

import { ActionRowBuilder, ButtonBuilder, ButtonStyle, userMention, type ButtonInteraction, type MessageComponentInteraction, type ModalSubmitInteraction } from "discord.js";
import {
  EloError,
  acceptParty,
  activePartyOf,
  addPenalty,
  closeParty,
  createParty,
  findEloMatch,
  findParty,
  getRating,
  joinRushQueue,
  leaveQueue,
  matchPlayers,
  partyMembers,
  ratedCount,
  reportEloMatch,
  resetEloSeason,
  setPartyMessage,
  startSearching,
  stopSearching,
  voteEloMatch,
} from "../../db/elo.ts";
import { findActiveByUser, findById, type Player } from "../../db/players.ts";
import { getGuildSettings } from "../../db/settings.ts";
import { MODES, SYSTEMS, isEloMode, isEloSystem, systemOf, type EloMode, type EloSystem, type Position, type Team } from "../../elo/rating.ts";
import {
  cancelAndAnnounce,
  finalizeAndAnnounce,
  playerLite,
  postLobbyCard,
  postReportCard,
  refreshLeaderboard,
  refreshLeaderboards,
  refreshLobbyCard,
  refreshReportCard,
  refreshRankedPanel,
  refreshScrimPanel,
  refreshRushQueue,
  shouldAutoFinalize,
  systemChannels,
  tryMatchParties,
  tryStartRush,
} from "../../elo/flow.ts";
import { penaltyPayload } from "../../elo/images.ts";
import { ELO_RANKED_ACTIVE } from "../../elo/season.ts";
import { BAN_OPTIONS, ELO_FIELDS, ELO_IDS, buildLeavePartyRow, buildLobbyModal, buildPenaltyModal, buildReportModal, buildResetConfirm, buildRushQueueMessage } from "../../elo/view.ts";
import { SELF_REGISTERED, buildSelfRegisterModal, submitSelfRegister } from "../../kayit/selfRegister.ts";
import { log } from "../../logger.ts";
import { MEDIA_MAX_BYTES, isImageType, mediaExtension } from "../../mac/validation.ts";
import { UploadError, saveUploadFromUrl } from "../../storage/uploads.ts";
import { audit } from "../audit.ts";
import { isMainAdmin, isStaff } from "../permissions.ts";
import type { AppContext, ComponentHandler } from "../types.ts";
import { EPHEMERAL, msg, ui, withWarnings } from "../ui.ts";

export { ELO_IDS };

type Replyable = MessageComponentInteraction<"cached"> | ModalSubmitInteraction<"cached">;
type Payload = { embeds: import("discord.js").EmbedBuilder[]; components?: import("discord.js").ActionRowBuilder<import("discord.js").ButtonBuilder>[] };

const NOT_REGISTERED = {
  ...msg.warning("Önce kaydol", "ELO / Ranked oynamak için kayıtlı olmalısın. Aşağıdaki **Kayıt Ol** butonuna bas, sonra tekrar dene."),
  components: [new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId("elo:kayit").setLabel("Kayıt Ol").setEmoji("🪪").setStyle(ButtonStyle.Primary))],
};
const STAFF_ONLY = msg.error("Bu işlem yetkililer içindir.", "Yetki yok");

async function respond(interaction: Replyable, payload: Payload): Promise<void> {
  if (interaction.deferred || interaction.replied) await interaction.editReply(payload);
  else await interaction.reply({ ...payload, ...EPHEMERAL });
}

function eloErrorText(err: unknown): string | null {
  return err instanceof EloError ? err.message : null;
}

/** Kayıtlı oyuncu; değilse kayıt penceresi açılır (buton) ya da Kayıt Ol butonu gösterilir. Kayıt olmadan ELO/Ranked oynanmaz. */
async function requirePlayer(interaction: Replyable, ctx: AppContext): Promise<Player | null> {
  const p = findActiveByUser(ctx.db, interaction.guildId, interaction.user.id);
  if (p?.status === "approved") return p;
  if (interaction.isButton() && !interaction.deferred && !interaction.replied) {
    await interaction.showModal(buildSelfRegisterModal("elo:kayitform"));
    return null;
  }
  await respond(interaction, NOT_REGISTERED);
  return null;
}

async function handleRegisterButton(interaction: ButtonInteraction<"cached">, ctx: AppContext): Promise<void> {
  const p = findActiveByUser(ctx.db, interaction.guildId, interaction.user.id);
  if (p?.status === "approved") return void (await respond(interaction, { embeds: [SELF_REGISTERED(p)] }));
  await interaction.showModal(buildSelfRegisterModal("elo:kayitform"));
}

async function handleRegisterForm(interaction: ModalSubmitInteraction<"cached">, ctx: AppContext): Promise<void> {
  await interaction.deferReply(EPHEMERAL);
  const p = await submitSelfRegister(interaction, ctx);
  if (p) await interaction.editReply({ embeds: [SELF_REGISTERED(p)] });
}

async function requireStaff(interaction: Replyable, ctx: AppContext): Promise<boolean> {
  if (isStaff(interaction.member, getGuildSettings(ctx.db, interaction.guildId))) return true;
  await respond(interaction, STAFF_ONLY);
  return false;
}

export const eloHandler: ComponentHandler = {
  prefix: "elo",
  async execute(interaction, ctx) {
    const [, action, a1, a2] = interaction.customId.split(":");
    const n1 = a1 ? Number.parseInt(a1, 10) : Number.NaN;

    // Bu sezon kapalı (2026-10-08): eski panellerdeki butonlar çalışmaz; yalnızca yetkili açık kalmış bir maçı iptal edebilir.
    if (!ELO_RANKED_ACTIVE && action !== "iptal") {
      return void (await respond(interaction, msg.info("ELO ve Ranked bu sezon kapalı", "Rakip bulmak için hazırlık maçı kanalındaki **Rakip Ara** butonunu kullan.")));
    }

    if (action === "kayit" && interaction.isButton()) return handleRegisterButton(interaction, ctx);
    if (action === "kayitform" && interaction.isModalSubmit()) return handleRegisterForm(interaction, ctx);
    if (action === "gir" && interaction.isButton() && (a1 === "gk" || a1 === "fw")) return handleJoin(interaction, ctx, a1);
    if (action === "cik" && interaction.isButton()) return handleLeave(interaction, ctx);
    if (action === "sonuc" && interaction.isButton() && Number.isInteger(n1)) return handleReportButton(interaction, ctx, n1);
    if (action === "sonucform" && interaction.isModalSubmit() && Number.isInteger(n1)) return handleReportForm(interaction, ctx, n1);
    if (action === "onay" && interaction.isButton() && Number.isInteger(n1)) return handleVote(interaction, ctx, n1, "confirm");
    if (action === "itiraz" && interaction.isButton() && Number.isInteger(n1)) return handleVote(interaction, ctx, n1, "dispute");
    if (action === "kesin" && interaction.isButton() && Number.isInteger(n1) && (a2 === "red" || a2 === "blue")) return handleDecide(interaction, ctx, n1, a2);
    if (action === "iptal" && interaction.isButton() && Number.isInteger(n1)) return handleCancel(interaction, ctx, n1);
    if (action === "lobi" && interaction.isButton() && isEloMode(a1) && MODES[a1].ranked) return handleLobbyButton(interaction, ctx, a1);
    if (action === "lobiform" && interaction.isModalSubmit() && isEloMode(a1) && MODES[a1].ranked) return handleLobbyForm(interaction, ctx, a1);
    if (action === "kabul" && interaction.isButton() && Number.isInteger(n1)) return handleAccept(interaction, ctx, n1);
    if (action === "ayril" && interaction.isButton() && Number.isInteger(n1)) return handleLeaveParty(interaction, ctx, n1);
    if (action === "ara" && interaction.isButton() && Number.isInteger(n1)) return handleSearch(interaction, ctx, n1);
    if (action === "durdur" && interaction.isButton() && Number.isInteger(n1)) return handleStopSearch(interaction, ctx, n1);
    if (action === "ceza" && interaction.isButton() && isEloSystem(a1)) return handlePenaltyButton(interaction, ctx, a1);
    if (action === "cezaform" && interaction.isModalSubmit() && isEloSystem(a1)) return handlePenaltyForm(interaction, ctx, a1);
    if (action === "kur" && interaction.isButton() && isEloSystem(a1)) return handleSetup(interaction, ctx, a1);
    if (action === "sifirla" && interaction.isButton() && isEloSystem(a1)) return handleResetAsk(interaction, ctx, a1);
    if (action === "sifirlaonay" && interaction.isButton() && isEloSystem(a1)) return handleReset(interaction, ctx, a1);

    log.warn("Geçersiz elo customId", { customId: interaction.customId, userId: interaction.user.id });
    await respond(interaction, msg.error("Bu buton geçerli değil."));
  },
};

// ---------------------------------------------------------------- ELO kuyruğu

async function handleJoin(interaction: ButtonInteraction<"cached">, ctx: AppContext, position: Position): Promise<void> {
  const p = await requirePlayer(interaction, ctx);
  if (!p) return;
  await interaction.deferReply(EPHEMERAL);
  let bumped: number | null = null;
  try {
    bumped = joinRushQueue(ctx.db, p.id, position).bumped;
  } catch (err) {
    const text = eloErrorText(err);
    if (text) return void (await respond(interaction, msg.error(text, "Kuyruğa girilemedi")));
    throw err;
  }
  log.info("ELO kuyruğuna girdi", { playerId: p.id, position, bumped });
  const match = await tryStartRush(ctx, interaction.guild);
  if (!match) await refreshRushQueue(ctx, interaction.guild);
  const bumpedNote = bumped === null ? "" : ` Sıra dolu olduğu için en son giren hücum (**${findById(ctx.db, bumped)?.gameName ?? `#${bumped}`}**) sıradan çıkarıldı.`;
  await respond(interaction, msg.success(match ? "Maç kuruldu!" : "Kuyruğa girdin", (match ? `Maç #${match.id} açıldı; maç konusuna bak.` : `${position === "gk" ? "Kaleci" : "Hücum"} olarak kuyruktasın. Puanın: ${getRating(ctx.db, p.id).rating}.`) + bumpedNote));
}

async function handleLeave(interaction: ButtonInteraction<"cached">, ctx: AppContext): Promise<void> {
  const p = await requirePlayer(interaction, ctx);
  if (!p) return;
  await interaction.deferReply(EPHEMERAL);
  const left = leaveQueue(ctx.db, p.id);
  if (left) await refreshRushQueue(ctx, interaction.guild);
  await respond(interaction, left ? msg.success("Kuyruktan çıktın") : msg.info("Kuyrukta değilsin"));
}

// ---------------------------------------------------------------- Sonuç bildirimi / onay

async function requireMatchPlayer(interaction: Replyable, ctx: AppContext, matchId: number, statuses: readonly string[]): Promise<{ player: Player; match: NonNullable<ReturnType<typeof findEloMatch>> } | null> {
  const p = await requirePlayer(interaction, ctx);
  if (!p) return null;
  const m = findEloMatch(ctx.db, matchId);
  if (!m) {
    await respond(interaction, msg.error("Maç bulunamadı."));
    return null;
  }
  if (!statuses.includes(m.status)) {
    await respond(interaction, msg.info("Bu maç için bu işlem kapalı", `Durum: ${m.status === "final" ? "kesinleşti" : m.status === "cancelled" ? "iptal" : m.status}`));
    return null;
  }
  if (!matchPlayers(ctx.db, m.id).some((x) => x.playerId === p.id)) {
    await respond(interaction, msg.error("Bu maçın oyuncusu değilsin.", "Yetki yok"));
    return null;
  }
  return { player: p, match: m };
}

async function handleReportButton(interaction: ButtonInteraction<"cached">, ctx: AppContext, matchId: number): Promise<void> {
  const r = await requireMatchPlayer(interaction, ctx, matchId, ["open", "reported"]);
  if (!r) return;
  await interaction.showModal(buildReportModal(matchId));
}

async function handleReportForm(interaction: ModalSubmitInteraction<"cached">, ctx: AppContext, matchId: number): Promise<void> {
  await interaction.deferReply(EPHEMERAL);
  const fail = (text: string) => interaction.editReply(msg.error(text, "Sonuç bildirilemedi"));
  const r = await requireMatchPlayer(interaction, ctx, matchId, ["open", "reported"]);
  if (!r) return;
  const red = Number.parseInt(interaction.fields.getTextInputValue(ELO_FIELDS.redScore).trim(), 10);
  const blue = Number.parseInt(interaction.fields.getTextInputValue(ELO_FIELDS.blueScore).trim(), 10);
  if (!Number.isInteger(red) || !Number.isInteger(blue) || red < 0 || blue < 0 || red > 99 || blue > 99) return void (await fail("Skorlar 0-99 arası sayı olmalı."));
  if (red === blue) return void (await fail("Beraberlik olmaz (altın gol); kazananı yazın."));
  const file = interaction.fields.getUploadedFiles(ELO_FIELDS.screenshot)?.first();
  if (!file || !isImageType(file.contentType)) return void (await fail("Skor ekran görüntüsü (resim) zorunlu."));
  let saved;
  try {
    saved = await saveUploadFromUrl(ctx.config.dataDir, `elo/${matchId}`, `skor-${Date.now()}.${mediaExtension(file.contentType, file.name)}`, file.url, MEDIA_MAX_BYTES);
  } catch (err) {
    if (err instanceof UploadError) return void (await fail(err.message));
    throw err;
  }
  try {
    if (!reportEloMatch(ctx.db, matchId, r.player.id, red, blue, saved.relativePath)) return void (await fail("Maçın durumu değişti."));
  } catch (err) {
    const text = eloErrorText(err);
    if (text) return void (await fail(text));
    throw err;
  }
  log.info("Sonuç bildirildi", { matchId, system: systemOf(r.match.mode), by: r.player.id, red, blue });
  const w = await postReportCard(ctx, interaction.guild, matchId);
  await interaction.editReply({ embeds: [withWarnings(ui.success("Sonuç bildirildi", `Kırmızı **${red} – ${blue}** Mavi. Rakip takımdan onay bekleniyor; itiraz gelmezse 10 dk içinde kesinleşir.`), w ? [w] : [])] });
}

async function handleVote(interaction: ButtonInteraction<"cached">, ctx: AppContext, matchId: number, vote: "confirm" | "dispute"): Promise<void> {
  const r = await requireMatchPlayer(interaction, ctx, matchId, ["reported"]);
  if (!r) return;
  await interaction.deferReply(EPHEMERAL);
  if (!voteEloMatch(ctx.db, matchId, r.player.id, vote)) return void (await respond(interaction, msg.info("Oy verilemedi; maçın durumu değişmiş olabilir")));
  log.info("Sonuç oyu", { matchId, playerId: r.player.id, vote });
  const players = matchPlayers(ctx.db, matchId);
  if (vote === "confirm" && shouldAutoFinalize(findEloMatch(ctx.db, matchId)!, players, new Date())) {
    const f = await finalizeAndAnnounce(ctx, interaction.guild, matchId, null);
    return void (await respond(interaction, { embeds: [withWarnings(ui.success("Sonuç kesinleşti", "Rakip onayları tamam; puanlar işlendi."), f.warning ? [f.warning] : [])] }));
  }
  await refreshReportCard(ctx, interaction.guild, matchId);
  await respond(interaction, msg.success(vote === "confirm" ? "Onayladın" : "İtiraz ettin", vote === "confirm" ? "Onayın kaydedildi." : "Yetkili karar verecek; konuya kanıt (SS) ekleyebilirsin."));
}

async function handleDecide(interaction: ButtonInteraction<"cached">, ctx: AppContext, matchId: number, winner: Team): Promise<void> {
  if (!(await requireStaff(interaction, ctx))) return;
  const m = findEloMatch(ctx.db, matchId);
  if (!m || (m.status !== "reported" && m.status !== "open")) return void (await respond(interaction, msg.info("Bu maç zaten sonuçlanmış")));
  await interaction.deferReply(EPHEMERAL);
  const f = await finalizeAndAnnounce(ctx, interaction.guild, matchId, interaction.user.id, winner);
  if (!f.ok) return void (await respond(interaction, msg.error("Kesinleştirilemedi; maçın durumu değişmiş olabilir.")));
  await respond(interaction, { embeds: [withWarnings(ui.success("Maç kesinleştirildi", `Kazanan: ${winner === "red" ? "Kırmızı" : "Mavi"}. Puanlar işlendi.`), f.warning ? [f.warning] : [])] });
  await audit(ctx, interaction.guild, { action: `${SYSTEMS[systemOf(m.mode)].label} maçı kesinleştirildi`, actorId: interaction.user.id, lines: [`**${MODES[m.mode].label} · Maç #${matchId}** · kazanan ${winner}`] });
}

async function handleCancel(interaction: ButtonInteraction<"cached">, ctx: AppContext, matchId: number): Promise<void> {
  if (!(await requireStaff(interaction, ctx))) return;
  await interaction.deferReply(EPHEMERAL);
  const m = findEloMatch(ctx.db, matchId);
  if (!m || !(await cancelAndAnnounce(ctx, interaction.guild, matchId, interaction.user.id))) return void (await respond(interaction, msg.info("Bu maç zaten sonuçlanmış ya da iptal edilmiş")));
  const label = SYSTEMS[systemOf(m.mode)].label;
  await respond(interaction, msg.success("Maç iptal edildi", `Puan işlenmedi; gerekiyorsa **${label} Ceza** ile ceza verin.`));
  await audit(ctx, interaction.guild, { action: `${label} maçı iptal edildi`, actorId: interaction.user.id, kind: "warning", lines: [`**${MODES[m.mode].label} · Maç #${matchId}**`] });
}

// ---------------------------------------------------------------- Ranked lobileri

async function handleLobbyButton(interaction: ButtonInteraction<"cached">, ctx: AppContext, mode: EloMode): Promise<void> {
  const p = await requirePlayer(interaction, ctx);
  if (!p) return;
  const existing = activePartyOf(ctx.db, p.id);
  if (existing) {
    // Lobi kartı silinmiş ya da atılamamış olabilir: oyuncu takılı kalmasın, ayrılma butonu burada da verilir.
    const components = existing.status === "matched" ? [] : [buildLeavePartyRow(existing.id)];
    return void (await respond(interaction, { ...msg.error(`Zaten #${existing.id} lobisindesin (${MODES[existing.mode].label}); önce ondan ayrıl.`, "Lobi kurulamadı"), components }));
  }
  if (MODES[mode].scrim && !getGuildSettings(ctx.db, interaction.guildId).scrimChannelId)
    return void (await respond(interaction, msg.error("Hazırlık maçı kanalı henüz ayarlanmadı; bir yetkiliye haber ver.", "Lobi kurulamadı")));
  await interaction.showModal(buildLobbyModal(mode));
}

async function handleLobbyForm(interaction: ModalSubmitInteraction<"cached">, ctx: AppContext, mode: EloMode): Promise<void> {
  await interaction.deferReply(EPHEMERAL);
  const fail = (text: string) => interaction.editReply(msg.error(text, "Lobi kurulamadı"));
  const p = await requirePlayer(interaction, ctx);
  if (!p) return;
  const size = MODES[mode].teamSize;
  const invited: number[] = [];
  if (size > 1) {
    const users = [...(interaction.fields.getSelectedUsers(ELO_FIELDS.players)?.values() ?? [])];
    for (const u of users) {
      const q = findActiveByUser(ctx.db, interaction.guildId, u.id);
      if (!q || q.status !== "approved") return void (await fail(`${userMention(u.id)} kayıtlı değil; önce ELO/Ranked panelindeki bir butona basıp kaydolmalı.`));
      invited.push(q.id);
    }
  }
  let party;
  try {
    party = createParty(ctx.db, mode, size, p.id, invited);
  } catch (err) {
    const text = eloErrorText(err);
    if (text) return void (await fail(text));
    throw err;
  }
  log.info("Ranked lobisi kuruldu", { partyId: party.id, mode, leader: p.id, invited });
  const posted = await postLobbyCard(ctx, interaction.guild, party);
  if (posted.messageId) setPartyMessage(ctx.db, party.id, posted.messageId);
  // 1v1: davetli yok → hemen aramaya başla.
  let extra = "";
  if (size === 1) {
    startSearching(ctx.db, party.id);
    await refreshLobbyCard(ctx, interaction.guild, party.id);
    const m = await tryMatchParties(ctx, interaction.guild, mode);
    extra = m ? ` Eşleşme bulundu: Maç #${m.id}!` : " Eşleşme aranıyor.";
  }
  await interaction.editReply({ embeds: [withWarnings(ui.success(`Lobi #${party.id} kuruldu`, `${MODES[mode].label}. ${size > 1 ? "Davetliler lobi kartındaki **Kabul Et** ile onaylayınca **Eşleşme Ara** açılır." : ""}${extra}`), posted.warning ? [posted.warning] : [])] });
}

async function requirePartyMember(interaction: Replyable, ctx: AppContext, partyId: number): Promise<{ player: Player; party: NonNullable<ReturnType<typeof findParty>> } | null> {
  const p = await requirePlayer(interaction, ctx);
  if (!p) return null;
  const party = findParty(ctx.db, partyId);
  if (!party) {
    await respond(interaction, msg.error("Lobi bulunamadı."));
    return null;
  }
  if (!partyMembers(ctx.db, partyId).some((m) => m.playerId === p.id)) {
    await respond(interaction, msg.error("Bu lobinin üyesi değilsin.", "Yetki yok"));
    return null;
  }
  return { player: p, party };
}

async function handleAccept(interaction: ButtonInteraction<"cached">, ctx: AppContext, partyId: number): Promise<void> {
  const r = await requirePartyMember(interaction, ctx, partyId);
  if (!r) return;
  await interaction.deferReply(EPHEMERAL);
  if (!acceptParty(ctx.db, partyId, r.player.id)) return void (await respond(interaction, msg.info("Zaten kabul etmişsin ya da lobi açık değil")));
  await refreshLobbyCard(ctx, interaction.guild, partyId);
  await respond(interaction, msg.success("Kabul ettin", "Herkes kabul edince lider **Eşleşme Ara** diyebilir."));
}

async function handleLeaveParty(interaction: ButtonInteraction<"cached">, ctx: AppContext, partyId: number): Promise<void> {
  const r = await requirePartyMember(interaction, ctx, partyId);
  if (!r) return;
  await interaction.deferReply(EPHEMERAL);
  if (r.party.status === "matched") return void (await respond(interaction, msg.error("Eşleşmiş lobiden ayrılamazsın; maç kesinleşince kapanır.")));
  if (!closeParty(ctx.db, partyId)) return void (await respond(interaction, msg.info("Lobi zaten kapalı")));
  await refreshLobbyCard(ctx, interaction.guild, partyId);
  await respond(interaction, msg.success("Lobi kapatıldı", "Bir üye ayrılınca lobi dağılır; yeniden kurabilirsiniz."));
}

async function handleSearch(interaction: ButtonInteraction<"cached">, ctx: AppContext, partyId: number): Promise<void> {
  const r = await requirePartyMember(interaction, ctx, partyId);
  if (!r) return;
  if (r.party.leaderPlayerId !== r.player.id) return void (await respond(interaction, msg.error("Eşleşmeyi yalnızca lobi lideri başlatır.", "Yetki yok")));
  await interaction.deferReply(EPHEMERAL);
  try {
    startSearching(ctx.db, partyId);
  } catch (err) {
    const text = eloErrorText(err);
    if (text) return void (await respond(interaction, msg.error(text, "Eşleşme aranamadı")));
    throw err;
  }
  await refreshLobbyCard(ctx, interaction.guild, partyId);
  const m = await tryMatchParties(ctx, interaction.guild, r.party.mode);
  await respond(interaction, msg.success(m ? "Eşleşme bulundu!" : "Eşleşme aranıyor", m ? `Maç #${m.id} açıldı; maç konusuna bakın.` : "Aynı modda arayan lobi olunca otomatik eşleşir; aralık bekledikçe genişler."));
}

async function handleStopSearch(interaction: ButtonInteraction<"cached">, ctx: AppContext, partyId: number): Promise<void> {
  const r = await requirePartyMember(interaction, ctx, partyId);
  if (!r) return;
  await interaction.deferReply(EPHEMERAL);
  if (!stopSearching(ctx.db, partyId)) return void (await respond(interaction, msg.info("Lobi arama durumunda değil")));
  await refreshLobbyCard(ctx, interaction.guild, partyId);
  await respond(interaction, msg.success("Arama durduruldu"));
}

// ---------------------------------------------------------------- Yetkili: ceza, kurulum, sıfırlama

async function handlePenaltyButton(interaction: ButtonInteraction<"cached">, ctx: AppContext, system: EloSystem): Promise<void> {
  if (!(await requireStaff(interaction, ctx))) return;
  await interaction.showModal(buildPenaltyModal(system));
}

async function handlePenaltyForm(interaction: ModalSubmitInteraction<"cached">, ctx: AppContext, system: EloSystem): Promise<void> {
  await interaction.deferReply(EPHEMERAL);
  if (!(await requireStaff(interaction, ctx))) return;
  const label = SYSTEMS[system].label;
  const fail = (text: string) => interaction.editReply(msg.error(text, "Ceza verilemedi"));
  const user = interaction.fields.getSelectedUsers(ELO_FIELDS.player)?.first();
  const target = user ? findActiveByUser(ctx.db, interaction.guildId, user.id) : null;
  if (!user || !target) return void (await fail("Oyuncu kayıtlı değil."));
  const rawMode = system === "ranked" ? interaction.fields.getStringSelectValues(ELO_FIELDS.mode)[0] : "rush";
  if (!isEloMode(rawMode) || systemOf(rawMode) !== system) return void (await fail("Mod seçilmedi."));
  const mode: EloMode = rawMode;
  const points = Number.parseInt(interaction.fields.getTextInputValue(ELO_FIELDS.points).trim(), 10);
  if (!Number.isInteger(points) || points < 0 || points > 1000) return void (await fail("Puan 0-1000 arası olmalı."));
  const banHours = Number.parseInt(interaction.fields.getStringSelectValues(ELO_FIELDS.ban)[0] ?? "0", 10);
  const reason = interaction.fields.getTextInputValue(ELO_FIELDS.reason).trim();
  const before = getRating(ctx.db, target.id, mode).rating;
  const party = system === "ranked" && banHours > 0 ? activePartyOf(ctx.db, target.id) : null;
  const pen = addPenalty(ctx.db, { playerId: target.id, system, mode, points: -points, banHours, reason, issuedBy: interaction.user.id });
  log.info(`${label} cezası`, { playerId: target.id, mode, points: -points, banHours, by: interaction.user.id });
  const lite = { ...playerLite(ctx, target.id, mode), rating: before - points };
  const settings = getGuildSettings(ctx.db, interaction.guildId);
  const resultsChannelId = system === "elo" ? settings.eloResultsChannelId : settings.rankedResultsChannelId;
  const warnings: string[] = [];
  if (resultsChannelId) {
    const ch = await interaction.guild.channels.fetch(resultsChannelId).catch(() => null);
    if (ch && ch.isTextBased() && ch.isSendable()) await ch.send(await penaltyPayload(ctx, interaction.guild, system, mode, lite, -points, pen.banUntil, reason, interaction.user.id)).catch(() => warnings.push("Ceza kanala yazılamadı."));
  } else warnings.push(`${label} sonuç kanalı ayarlı değil; ceza yalnızca loga yazıldı.`);
  if (system === "elo") await refreshRushQueue(ctx, interaction.guild);
  else if (party) await refreshLobbyCard(ctx, interaction.guild, party.id);
  const lb = await refreshLeaderboard(ctx, interaction.guild, system);
  if (lb) warnings.push(lb);
  const modeLabel = system === "elo" ? "ELO" : MODES[mode].label;
  const banLabel = BAN_OPTIONS.find((o) => o.hours === banHours)?.label ?? `${banHours} saat`;
  const banWord = system === "elo" ? "kuyruğa girme" : "eşleşme arama";
  await interaction.editReply({ embeds: [withWarnings(ui.success("Ceza verildi", `${userMention(user.id)} — ${reason}: ${points > 0 ? `**−${points}** ${modeLabel} puanı (${before} → ${before - points})` : "puan yok"}${pen.banUntil ? ` · ${banWord} yasağı ${banLabel}` : ""}`), warnings)] });
  await audit(ctx, interaction.guild, { action: `${label} cezası`, actorId: interaction.user.id, kind: "warning", lines: [`**Oyuncu:** ${target.gameName}${target.gameId} (${userMention(user.id)})`, `**Mod:** ${modeLabel} · **Puan:** −${points} · **Yasak:** ${pen.banUntil ? `${banLabel} ${banWord}` : "yok"}`, `**Sebep:** ${reason}`] });
}

async function handleSetup(interaction: ButtonInteraction<"cached">, ctx: AppContext, system: EloSystem): Promise<void> {
  if (!isMainAdmin(interaction.member, ctx.db)) return void (await respond(interaction, msg.error("Bu işlemi yalnızca ana yönetici yapabilir.", "Yetki yok")));
  await interaction.deferReply(EPHEMERAL);
  const settings = getGuildSettings(ctx.db, interaction.guildId);
  const warnings: string[] = [];
  if (system === "elo") {
    const q = await refreshRushQueue(ctx, interaction.guild);
    if (q) warnings.push(q);
  } else {
    const r = await refreshRankedPanel(ctx, interaction.guild);
    if (r) warnings.push(r);
    const sc = await refreshScrimPanel(ctx, interaction.guild);
    if (sc) warnings.push(sc);
  }
  const label = SYSTEMS[system].label;
  if (!systemChannels(settings, system).leaderboard) warnings.push(`${label} liderlik kanalı ayarlı değil (Kanal Ayarla → ${label} kanalları); tablo atılmadı.`);
  const lb = await refreshLeaderboard(ctx, interaction.guild, system);
  if (lb) warnings.push(lb);
  await interaction.editReply({ embeds: [withWarnings(ui.success(`${label} panelleri kuruldu`, system === "elo" ? "ELO kuyruk mesajı ve ELO liderlik tablosu ayarlı kanallara atıldı/yenilendi." : "Ranked lobi paneli, Hazırlık Maçı paneli ve Ranked liderlik tablosu ayarlı kanallara atıldı/yenilendi."), warnings)] });
  await audit(ctx, interaction.guild, { action: `${label} panelleri kuruldu`, actorId: interaction.user.id, lines: warnings.map((w) => `⚠️ ${w}`) });
}

async function handleResetAsk(interaction: ButtonInteraction<"cached">, ctx: AppContext, system: EloSystem): Promise<void> {
  if (!isMainAdmin(interaction.member, ctx.db)) return void (await respond(interaction, msg.error("Bu işlemi yalnızca ana yönetici yapabilir.", "Yetki yok")));
  await interaction.reply({ ...buildResetConfirm(system, ratedCount(ctx.db, system)), ...EPHEMERAL });
}

async function handleReset(interaction: ButtonInteraction<"cached">, ctx: AppContext, system: EloSystem): Promise<void> {
  if (!isMainAdmin(interaction.member, ctx.db)) return void (await respond(interaction, msg.error("Bu işlemi yalnızca ana yönetici yapabilir.", "Yetki yok")));
  await interaction.deferUpdate();
  const label = SYSTEMS[system].label;
  const count = resetEloSeason(ctx.db, system, `${label} sezonu ${new Date().toISOString().slice(0, 10)}`, interaction.user.id);
  log.info(`${label} sezonu sıfırlandı`, { count, by: interaction.user.id });
  await refreshLeaderboards(ctx, interaction.guild);
  await interaction.editReply({ embeds: [ui.success(`${label} sezonu sıfırlandı`, `${count} kayıt arşive alındı; ELO ve Ranked puanları (ortak puan) 1000'e döndü.`)], components: [] });
  await audit(ctx, interaction.guild, { action: `${label} sezonu sıfırlandı`, actorId: interaction.user.id, kind: "warning", lines: [`**Arşivlenen kayıt:** ${count}`] });
}

/** Yetkili panelinden "ELO Kuyruğu" mesajını yeniden çizmek için dışa açık yardımcı. */
export { buildRushQueueMessage };
