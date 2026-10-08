// Transfer akışları (kullanıcı spec'i 2026-09-20). Dönem açıkken (lig kartı → Transfer Dönemini Başlat) transfer kanalındaki mesajdan:
//   kaptan (C1/C2) → Oyuncu Transfer Et (takımsız oyuncu; yetkili onayında kadroya girer, takım rolü verilir) / Oyuncu Feshle;
//   oyuncu → Kendini Feshle. Talep mesajında kaptan "Transferi İptal Et", yetkili "Onayla / Reddet".
// Yetkili paneli → Zorunlu Transfer / Zorunlu Fesih: sezon içinde de, dönemden bağımsız (kadro düzenleme yetkisi).
// Bütün cevaplar kişiye özel; transfer/fesih mesajları ligin kanallarına, kayıt log kanalına düşer.

import { userMention, type ButtonInteraction, type MessageComponentInteraction, type ModalSubmitInteraction } from "discord.js";
import { findLeagueById, findLeagueForTeam, type League } from "../../db/leagues.ts";
import { DuplicateRegistrationError, findActiveByGameId, findActiveByUser, insertApproved, type Player } from "../../db/players.ts";
import { QUICK_PLACEHOLDER, parseQuickIdentity } from "../../kayit/quick.ts";
import { welcomeAddedPlayer } from "../../kayit/welcome.ts";
import { getCurrentSeason } from "../../db/seasons.ts";
import { getGuildSettings } from "../../db/settings.ts";
import { findActiveByPlayer, findApplicationById, getRoster, listApplications } from "../../db/teams.ts";
import {
  TransferError,
  applyForcedTransfer,
  applyTransferApproval,
  closeTransfer,
  createTransfer,
  findTransferById,
  releaseMember,
} from "../../db/transfers.ts";
import { log } from "../../logger.ts";
import { postOfficialTransfer, postRelease, postTransfer, refreshTransferMessage, teamLite, teamRole } from "../../transfer/flow.ts";
import {
  TRANSFER_FIELDS,
  TRANSFER_IDS,
  buildForcedReleaseModal,
  buildForcedTransferModal,
  buildReleaseModal,
  buildSelfReleaseConfirm,
  buildTransferModal,
  playerLabel,
} from "../../transfer/view.ts";
import { audit } from "../audit.ts";
import { captainContext, type CaptainContext } from "../captain.ts";
import { hasPermission, isStaff } from "../permissions.ts";
import type { AppContext, ComponentHandler } from "../types.ts";
import { EPHEMERAL, msg, ui, withWarnings } from "../ui.ts";

export { TRANSFER_IDS };

type Replyable = MessageComponentInteraction<"cached"> | ModalSubmitInteraction<"cached">;
type Payload = { embeds: import("discord.js").EmbedBuilder[]; components?: import("discord.js").ActionRowBuilder<import("discord.js").ButtonBuilder>[] };

const NOT_CAPTAIN = msg.error("Bu işlemi yalnızca takım kaptanları (C1/C2) yapabilir.", "Kaptan değilsin");
const NO_PERMISSION = msg.error("Bu işlem için yetkin yok.", "Yetki yok");

async function respond(interaction: Replyable, payload: Payload): Promise<void> {
  if (interaction.deferred || interaction.replied) await interaction.editReply(payload);
  else await interaction.reply({ ...payload, ...EPHEMERAL });
}

export const transferHandler: ComponentHandler = {
  prefix: "transfer",
  async execute(interaction, ctx) {
    const [, action, arg] = interaction.customId.split(":");
    const n = arg ? Number.parseInt(arg, 10) : Number.NaN;

    if (action === "et" && interaction.isButton() && Number.isInteger(n)) return handleTransferButton(interaction, ctx, n);
    if (action === "etform" && interaction.isModalSubmit() && Number.isInteger(n)) return handleTransferForm(interaction, ctx, n);
    if (action === "fesih" && interaction.isButton() && Number.isInteger(n)) return handleReleaseButton(interaction, ctx, n);
    if (action === "fesihform" && interaction.isModalSubmit() && Number.isInteger(n)) return handleReleaseForm(interaction, ctx, n);
    if (action === "kendi" && interaction.isButton() && Number.isInteger(n)) return handleSelfReleaseAsk(interaction, ctx, n);
    if (action === "kendionay" && interaction.isButton() && Number.isInteger(n)) return handleSelfRelease(interaction, ctx, n);
    if (action === "iptal" && interaction.isButton() && Number.isInteger(n)) return handleCancel(interaction, ctx, n);
    if (action === "onay" && interaction.isButton() && Number.isInteger(n)) return handleApprove(interaction, ctx, n);
    if (action === "red" && interaction.isButton() && Number.isInteger(n)) return handleReject(interaction, ctx, n);
    if (action === "zorunlu" && interaction.isButton()) return handleForcedButton(interaction, ctx);
    if (action === "zorunluform" && interaction.isModalSubmit()) return handleForcedForm(interaction, ctx);
    if (action === "zfesih" && interaction.isButton()) return handleForcedReleaseButton(interaction, ctx);
    if (action === "zfesihform" && interaction.isModalSubmit()) return handleForcedReleaseForm(interaction, ctx);

    log.warn("Geçersiz transfer customId", { customId: interaction.customId, userId: interaction.user.id });
    await respond(interaction, msg.error("Bu buton geçerli değil."));
  },
};

// ---------------------------------------------------------------- Ortak kontroller

/** Lig bu sunucuda, bitmemiş ve transfer dönemi açık mı? Değilse cevap verilmiş, null döner. */
async function requireOpenWindow(interaction: Replyable, ctx: AppContext, leagueId: number): Promise<League | null> {
  const league = findLeagueById(ctx.db, leagueId);
  if (!league || league.guildId !== interaction.guildId) {
    await respond(interaction, msg.error("Lig bulunamadı."));
    return null;
  }
  if (league.status === "finished" || !league.transferOpen) {
    await respond(interaction, msg.info("Transfer dönemi kapalı", `**${league.name}** için transfer dönemi şu an açık değil.`));
    return null;
  }
  return league;
}

/** Basan kişi bu ligdeki bir takımın kaptanı mı? */
async function requireCaptainInLeague(interaction: Replyable, ctx: AppContext, league: League): Promise<CaptainContext | null> {
  const cap = captainContext(ctx, interaction.guildId, interaction.user.id);
  if (!cap) {
    await respond(interaction, NOT_CAPTAIN);
    return null;
  }
  if (findLeagueForTeam(ctx.db, cap.seasonId, cap.teamId)?.id !== league.id) {
    await respond(interaction, msg.error(`Takımın **${league.name}** liginde değil.`, "Yetki yok"));
    return null;
  }
  return cap;
}

/**
 * Transfer formlarında oyuncu: veritabanındaysa o kayıt; yoksa formdaki "isim #ID mevki" satırıyla veritabanına eklenir
 * (ayrı kayıt adımı yok, 2026-10-07) ve karşılanır (rol, takma ad, ID kartı, DM). Uyarılar `warnings`e eklenir.
 */
async function pickOrAddPlayer(
  interaction: ModalSubmitInteraction<"cached">,
  ctx: AppContext,
  via: string,
  warnings: string[],
): Promise<{ player: Player } | { error: string }> {
  const user = interaction.fields.getSelectedUsers(TRANSFER_FIELDS.player)?.first();
  if (!user) return { error: "Oyuncu seçilmedi." };
  const existing = findActiveByUser(ctx.db, interaction.guildId, user.id);
  if (existing?.status === "approved") return { player: existing };
  if (user.bot) return { error: "Bot transfer edilemez." };
  const raw = interaction.fields.fields.has(TRANSFER_FIELDS.identity) ? interaction.fields.getTextInputValue(TRANSFER_FIELDS.identity).trim() : "";
  if (!raw && !existing) {
    return { error: `${userMention(user.id)} veritabanında yok. Formdaki **isim #ID** alanına oyun içi ismini ve ID'sini yaz (örnek: ${QUICK_PLACEHOLDER}).` };
  }
  let info = null;
  if (!existing) {
    const parsed = parseQuickIdentity(raw);
    if (!parsed.ok) return { error: parsed.error };
    const owner = findActiveByGameId(ctx.db, interaction.guildId, parsed.value.gameId);
    if (owner) return { error: `${parsed.value.gameId} ID'si başka bir oyuncuda kayıtlı (${userMention(owner.discordUserId)}). Hata varsa yetkililere yaz.` };
    info = parsed.value;
  }
  let player: Player;
  try {
    player = insertApproved(ctx.db, {
      guildId: interaction.guildId,
      discordUserId: user.id,
      gameName: info?.gameName ?? existing!.gameName,
      gameId: info?.gameId ?? existing!.gameId,
      position: info?.position ?? existing?.position ?? null,
      addedBy: interaction.user.id,
    });
  } catch (err) {
    if (err instanceof DuplicateRegistrationError) return { error: "Oyuncu ya da ID az önce veritabanına eklendi; tekrar dene." };
    throw err;
  }
  log.info("Oyuncu transferle veritabanına eklendi", { playerId: player.id, by: interaction.user.id });
  warnings.push(...(await welcomeAddedPlayer(interaction.guild, ctx, player, via)));
  return { player };
}

/** Formdaki kişi seçiciden onaylı kayıtlı oyuncu. */
function selectedPlayer(interaction: ModalSubmitInteraction<"cached">, ctx: AppContext): { player: Player } | { error: string } {
  const user = interaction.fields.getSelectedUsers(TRANSFER_FIELDS.player)?.first();
  if (!user) return { error: "Oyuncu seçilmedi." };
  const player = findActiveByUser(ctx.db, interaction.guildId, user.id);
  if (!player || player.status !== "approved") return { error: `${userMention(user.id)} lig veritabanında yok.` };
  return { player };
}

function transferErrorText(err: unknown): string | null {
  return err instanceof TransferError ? err.message : null;
}

// ---------------------------------------------------------------- Kaptan: Oyuncu Transfer Et

async function handleTransferButton(interaction: ButtonInteraction<"cached">, ctx: AppContext, leagueId: number): Promise<void> {
  const league = await requireOpenWindow(interaction, ctx, leagueId);
  if (!league) return;
  const cap = await requireCaptainInLeague(interaction, ctx, league);
  if (!cap) return;
  await interaction.showModal(buildTransferModal(league.id, teamLite(ctx, cap.teamId).name));
}

async function handleTransferForm(interaction: ModalSubmitInteraction<"cached">, ctx: AppContext, leagueId: number): Promise<void> {
  await interaction.deferReply(EPHEMERAL);
  const fail = (text: string) => interaction.editReply(msg.error(text, "Transfer yapılamadı"));
  const league = await requireOpenWindow(interaction, ctx, leagueId);
  if (!league) return;
  const cap = await requireCaptainInLeague(interaction, ctx, league);
  if (!cap) return;
  const addWarnings: string[] = [];
  const picked = await pickOrAddPlayer(interaction, ctx, `**${teamLite(ctx, cap.teamId).name}** kaptanı transfer talebinde`, addWarnings);
  if ("error" in picked) return void (await fail(picked.error));
  const { player } = picked;

  let transfer;
  try {
    transfer = createTransfer(ctx.db, { leagueId: league.id, seasonId: league.seasonId, teamId: cap.teamId, playerId: player.id, requestedBy: interaction.user.id });
  } catch (err) {
    const text = transferErrorText(err);
    if (text) return void (await fail(text));
    throw err;
  }
  const team = teamLite(ctx, cap.teamId);
  log.info("Transfer talebi", { transferId: transfer.id, leagueId: league.id, teamId: cap.teamId, playerId: player.id, by: interaction.user.id });
  const w = await postTransfer(ctx, interaction.guild, league, transfer);
  await interaction.editReply({ embeds: [withWarnings(ui.success("Transfer talebi gönderildi", `${playerLabel(player)} → **${team.name}**. Yetkili onaylayınca kadroya girer ve takım rolü verilir; o zamana kadar **Transferi İptal Et** diyebilirsin.`), [...new Set(addWarnings), ...(w ? [w] : [])])] });
  await audit(ctx, interaction.guild, { action: "Transfer talebi", actorId: interaction.user.id, lines: [`**Lig:** ${league.name}`, `**Oyuncu:** ${player.gameName}${player.gameId} → **${team.name}** (transfer #${transfer.id})`] });
}

// ---------------------------------------------------------------- Kaptan: Oyuncu Feshle

async function handleReleaseButton(interaction: ButtonInteraction<"cached">, ctx: AppContext, leagueId: number): Promise<void> {
  const league = await requireOpenWindow(interaction, ctx, leagueId);
  if (!league) return;
  const cap = await requireCaptainInLeague(interaction, ctx, league);
  if (!cap) return;
  await interaction.showModal(buildReleaseModal(league.id, teamLite(ctx, cap.teamId).name));
}

async function handleReleaseForm(interaction: ModalSubmitInteraction<"cached">, ctx: AppContext, leagueId: number): Promise<void> {
  await interaction.deferReply(EPHEMERAL);
  const fail = (text: string) => interaction.editReply(msg.error(text, "Fesih yapılamadı"));
  const league = await requireOpenWindow(interaction, ctx, leagueId);
  if (!league) return;
  const cap = await requireCaptainInLeague(interaction, ctx, league);
  if (!cap) return;
  const picked = selectedPlayer(interaction, ctx);
  if ("error" in picked) return void (await fail(picked.error));
  const { player } = picked;
  const membership = findActiveByPlayer(ctx.db, league.seasonId, player.id);
  if (!membership || membership.application.id !== cap.teamId) return void (await fail(`${playerLabel(player)} senin takımının kadrosunda değil.`));

  let release;
  try {
    release = releaseMember(ctx.db, { leagueId: league.id, seasonId: league.seasonId, teamId: cap.teamId, playerId: player.id, kind: "captain", releasedBy: interaction.user.id });
  } catch (err) {
    const text = transferErrorText(err);
    if (text) return void (await fail(text));
    throw err;
  }
  const team = teamLite(ctx, cap.teamId);
  log.info("Oyuncu feshedildi (kaptan)", { releaseId: release.id, leagueId: league.id, teamId: cap.teamId, playerId: player.id, by: interaction.user.id });
  const warnings = await teamRole(interaction.guild, cap.teamId, team.roleId, player.discordUserId, "remove", `Fesih #${release.id} (kaptan ${interaction.user.tag})`);
  const w = await postRelease(ctx, interaction.guild, league, release);
  if (w) warnings.push(w);
  await interaction.editReply({ embeds: [withWarnings(ui.success("Oyuncu feshedildi", `${playerLabel(player)} **${team.name}** kadrosundan çıkarıldı; takım rolü alındı. Kadro: ${getRoster(ctx.db, cap.teamId).length} kişi.`), warnings)] });
  await audit(ctx, interaction.guild, { action: "Oyuncu feshedildi (kaptan)", actorId: interaction.user.id, kind: "warning", lines: [`**Lig:** ${league.name}`, `**Oyuncu:** ${player.gameName}${player.gameId} — **${team.name}** (fesih #${release.id})`, ...warnings.map((x) => `⚠️ ${x}`)] });
}

// ---------------------------------------------------------------- Oyuncu: Kendini Feshle

async function selfReleaseContext(interaction: Replyable, ctx: AppContext, league: League): Promise<{ player: Player; teamId: number } | null> {
  const player = findActiveByUser(ctx.db, interaction.guildId, interaction.user.id);
  if (!player || player.status !== "approved") {
    await respond(interaction, msg.error("Lig veritabanında yoksun.", "Kayıt yok"));
    return null;
  }
  const membership = findActiveByPlayer(ctx.db, league.seasonId, player.id);
  if (!membership) {
    await respond(interaction, msg.info("Takımın yok", "Bu sezon bir takımda değilsin."));
    return null;
  }
  if (findLeagueForTeam(ctx.db, league.seasonId, membership.application.id)?.id !== league.id) {
    await respond(interaction, msg.error(`Takımın **${league.name}** liginde değil.`, "Yetki yok"));
    return null;
  }
  if (membership.role !== "player") {
    await respond(interaction, msg.error("Kaptanlar kendini feshedemez; önce yetkiliye başvurup kaptanlığı devret.", "Kaptan"));
    return null;
  }
  return { player, teamId: membership.application.id };
}

async function handleSelfReleaseAsk(interaction: ButtonInteraction<"cached">, ctx: AppContext, leagueId: number): Promise<void> {
  const league = await requireOpenWindow(interaction, ctx, leagueId);
  if (!league) return;
  const me = await selfReleaseContext(interaction, ctx, league);
  if (!me) return;
  await interaction.reply({ ...buildSelfReleaseConfirm(league.id, teamLite(ctx, me.teamId).name), ...EPHEMERAL });
}

async function handleSelfRelease(interaction: ButtonInteraction<"cached">, ctx: AppContext, leagueId: number): Promise<void> {
  const league = await requireOpenWindow(interaction, ctx, leagueId);
  if (!league) return;
  const me = await selfReleaseContext(interaction, ctx, league);
  if (!me) return;
  await interaction.deferUpdate();
  let release;
  try {
    release = releaseMember(ctx.db, { leagueId: league.id, seasonId: league.seasonId, teamId: me.teamId, playerId: me.player.id, kind: "self", releasedBy: interaction.user.id });
  } catch (err) {
    const text = transferErrorText(err);
    if (text) return void (await interaction.followUp({ ...msg.error(text, "Fesih yapılamadı"), ...EPHEMERAL }));
    throw err;
  }
  const team = teamLite(ctx, me.teamId);
  log.info("Oyuncu kendini feshetti", { releaseId: release.id, leagueId: league.id, teamId: me.teamId, playerId: me.player.id });
  const warnings = await teamRole(interaction.guild, me.teamId, team.roleId, interaction.user.id, "remove", `Fesih #${release.id} (kendi isteğiyle)`);
  const w = await postRelease(ctx, interaction.guild, league, release);
  if (w) warnings.push(w);
  await interaction.editReply({ embeds: [withWarnings(ui.success("Takımdan ayrıldın", `**${team.name}** kadrosundan çıktın; takım rolün alındı. Yeni takıma ancak yetkili onaylı transferle girebilirsin.`), warnings)], components: [] });
  await audit(ctx, interaction.guild, { action: "Oyuncu kendini feshetti", actorId: interaction.user.id, kind: "warning", lines: [`**Lig:** ${league.name}`, `**Oyuncu:** ${me.player.gameName}${me.player.gameId} — **${team.name}** (fesih #${release.id})`] });
}

// ---------------------------------------------------------------- Talep mesajı: iptal / onay / red

async function handleCancel(interaction: ButtonInteraction<"cached">, ctx: AppContext, transferId: number): Promise<void> {
  const t = findTransferById(ctx.db, transferId);
  if (!t) return void (await respond(interaction, msg.error("Transfer bulunamadı.")));
  if (t.status !== "pending") return void (await respond(interaction, msg.info("Bu transfer zaten sonuçlanmış")));
  const settings = getGuildSettings(ctx.db, interaction.guildId);
  const cap = captainContext(ctx, interaction.guildId, interaction.user.id);
  if (!(cap && cap.teamId === t.teamId) && !isStaff(interaction.member, settings)) {
    return void (await respond(interaction, msg.error("Transferi yalnızca talep eden takımın kaptanları (ya da yetkili) iptal edebilir.", "Yetki yok")));
  }
  await interaction.deferUpdate();
  if (!closeTransfer(ctx.db, transferId, "cancelled", interaction.user.id)) return void (await interaction.followUp({ ...msg.info("Bu transfer az önce sonuçlandı"), ...EPHEMERAL }));
  log.info("Transfer iptal edildi", { transferId, by: interaction.user.id });
  await refreshTransferMessage(ctx, interaction.guild, transferId);
  await interaction.followUp({ ...msg.success("Transfer iptal edildi"), ...EPHEMERAL });
  await audit(ctx, interaction.guild, { action: "Transfer iptal edildi", actorId: interaction.user.id, lines: [`**Transfer #${transferId}:** ${playerLabel(playerOf(ctx, t.playerId))} → ${teamLite(ctx, t.teamId).name}`] });
}

function playerOf(ctx: AppContext, playerId: number) {
  const p = ctx.db.prepare("SELECT discord_user_id, game_name, game_id FROM players WHERE id = ?").get(playerId) as { discord_user_id: string; game_name: string; game_id: string } | undefined;
  return p ? { discordUserId: p.discord_user_id, gameName: p.game_name, gameId: p.game_id } : { discordUserId: "0", gameName: `#${playerId}`, gameId: "" };
}

async function handleApprove(interaction: ButtonInteraction<"cached">, ctx: AppContext, transferId: number): Promise<void> {
  const settings = getGuildSettings(ctx.db, interaction.guildId);
  if (!isStaff(interaction.member, settings)) return void (await respond(interaction, NO_PERMISSION));
  const t = findTransferById(ctx.db, transferId);
  if (!t) return void (await respond(interaction, msg.error("Transfer bulunamadı.")));
  if (t.status !== "pending") return void (await respond(interaction, msg.info("Bu transfer zaten sonuçlanmış")));
  await interaction.deferUpdate();
  const r = applyTransferApproval(ctx.db, transferId, interaction.user.id);
  if (!r.ok) {
    const text = r.code === "has_team" ? "Oyuncu artık takımsız değil (başka takıma girmiş); transferi **reddet**." : r.code === "roster_full" ? "Hedef kadro dolu; transferi **reddet**." : "Bu transfer az önce sonuçlandı.";
    return void (await interaction.followUp({ ...msg.error(text, "Onaylanamadı"), ...EPHEMERAL }));
  }
  const team = teamLite(ctx, t.teamId);
  const player = playerOf(ctx, t.playerId);
  log.info("Transfer onaylandı", { transferId, teamId: t.teamId, playerId: t.playerId, by: interaction.user.id });
  const warnings = await teamRole(interaction.guild, t.teamId, team.roleId, player.discordUserId, "add", `Transfer #${transferId} onayı (${interaction.user.tag})`);
  const rosterSize = getRoster(ctx.db, t.teamId).length;
  await refreshTransferMessage(ctx, interaction.guild, transferId, rosterSize);
  const wo = await postOfficialTransfer(ctx, interaction.guild, transferId, rosterSize);
  if (wo) warnings.push(wo);
  await interaction.followUp({ embeds: [withWarnings(ui.success("Transfer onaylandı", `${playerLabel(player)} **${team.name}** kadrosuna girdi; takım rolü verildi.`), warnings)], ...EPHEMERAL });
  await audit(ctx, interaction.guild, { action: "Transfer onaylandı", actorId: interaction.user.id, kind: "success", lines: [`**Transfer #${transferId}:** ${player.gameName}${player.gameId} → **${team.name}**`, ...warnings.map((x) => `⚠️ ${x}`)] });
}

async function handleReject(interaction: ButtonInteraction<"cached">, ctx: AppContext, transferId: number): Promise<void> {
  const settings = getGuildSettings(ctx.db, interaction.guildId);
  if (!isStaff(interaction.member, settings)) return void (await respond(interaction, NO_PERMISSION));
  const t = findTransferById(ctx.db, transferId);
  if (!t) return void (await respond(interaction, msg.error("Transfer bulunamadı.")));
  if (t.status !== "pending") return void (await respond(interaction, msg.info("Bu transfer zaten sonuçlanmış")));
  await interaction.deferUpdate();
  if (!closeTransfer(ctx.db, transferId, "rejected", interaction.user.id)) return void (await interaction.followUp({ ...msg.info("Bu transfer az önce sonuçlandı"), ...EPHEMERAL }));
  log.info("Transfer reddedildi", { transferId, by: interaction.user.id });
  await refreshTransferMessage(ctx, interaction.guild, transferId);
  await interaction.followUp({ ...msg.success("Transfer reddedildi"), ...EPHEMERAL });
  await audit(ctx, interaction.guild, { action: "Transfer reddedildi", actorId: interaction.user.id, kind: "error", lines: [`**Transfer #${transferId}:** ${playerLabel(playerOf(ctx, t.playerId))} → ${teamLite(ctx, t.teamId).name}`] });
}

// ---------------------------------------------------------------- Yetkili: Zorunlu transfer / fesih (sezon içinde de)

async function requireRosterPermission(interaction: Replyable, ctx: AppContext): Promise<boolean> {
  if (hasPermission(interaction.member, ctx.db, "takim-duzenle")) return true;
  log.warn("Yetkisiz zorunlu transfer/fesih denemesi", { userId: interaction.user.id });
  await respond(interaction, NO_PERMISSION);
  return false;
}

async function handleForcedButton(interaction: ButtonInteraction<"cached">, ctx: AppContext): Promise<void> {
  if (!(await requireRosterPermission(interaction, ctx))) return;
  const season = getCurrentSeason(ctx.db, interaction.guildId);
  if (!season) return void (await respond(interaction, msg.error("Henüz sezon yok.")));
  const teams = listApplications(ctx.db, season.id, "approved").map((a) => ({ id: a.id, name: a.name, size: getRoster(ctx.db, a.id).length }));
  if (teams.length === 0) return void (await respond(interaction, msg.info("Onaylı takım yok")));
  await interaction.showModal(buildForcedTransferModal(teams));
}

async function handleForcedForm(interaction: ModalSubmitInteraction<"cached">, ctx: AppContext): Promise<void> {
  await interaction.deferReply(EPHEMERAL);
  const fail = (text: string) => interaction.editReply(msg.error(text, "Zorunlu transfer yapılamadı"));
  if (!(await requireRosterPermission(interaction, ctx))) return;
  const season = getCurrentSeason(ctx.db, interaction.guildId);
  if (!season) return void (await fail("Henüz sezon yok."));
  const addWarnings: string[] = [];
  const picked = await pickOrAddPlayer(interaction, ctx, "Yetkili zorunlu transferde", addWarnings);
  if ("error" in picked) return void (await fail(picked.error));
  const { player } = picked;
  const teamId = Number.parseInt(interaction.fields.getStringSelectValues(TRANSFER_FIELDS.team)[0] ?? "", 10);
  const target = Number.isInteger(teamId) ? findApplicationById(ctx.db, teamId) : null;
  if (!target || target.seasonId !== season.id || target.status !== "approved") return void (await fail("Hedef takım geçersiz."));
  const reason = interaction.fields.fields.has(TRANSFER_FIELDS.reason) ? interaction.fields.getTextInputValue(TRANSFER_FIELDS.reason).trim() || null : null;

  const current = findActiveByPlayer(ctx.db, season.id, player.id);
  const sourceLeague = current ? findLeagueForTeam(ctx.db, season.id, current.application.id) : null;
  const targetLeague = findLeagueForTeam(ctx.db, season.id, target.id);
  let result;
  try {
    result = applyForcedTransfer(ctx.db, { targetLeagueId: targetLeague?.id ?? null, sourceLeagueId: sourceLeague?.id ?? null, seasonId: season.id, teamId: target.id, playerId: player.id, by: interaction.user.id, reason });
  } catch (err) {
    const text = transferErrorText(err);
    if (text) return void (await fail(text));
    throw err;
  }
  log.info("Zorunlu transfer", { transferId: result.transfer.id, releaseId: result.release?.id ?? null, playerId: player.id, teamId: target.id, by: interaction.user.id });
  const reasonTag = `Zorunlu transfer #${result.transfer.id} (yetkili ${interaction.user.tag})`;
  const warnings: string[] = [];
  if (result.release) {
    warnings.push(...(await teamRole(interaction.guild, result.release.teamId, findApplicationById(ctx.db, result.release.teamId)?.roleId ?? null, player.discordUserId, "remove", reasonTag)));
    const w = await postRelease(ctx, interaction.guild, sourceLeague, result.release);
    if (w) warnings.push(w);
  }
  warnings.push(...(await teamRole(interaction.guild, target.id, target.roleId, player.discordUserId, "add", reasonTag)));
  const w2 = await postTransfer(ctx, interaction.guild, targetLeague, result.transfer, getRoster(ctx.db, target.id).length);
  if (w2) warnings.push(w2);
  const from = result.release ? ` (**${teamLite(ctx, result.release.teamId).name}** takımından zorunlu feshedildi)` : "";
  await interaction.editReply({ embeds: [withWarnings(ui.success("Zorunlu transfer yapıldı", `${playerLabel(player)} → **${target.name}**${from}. Takım rolü verildi.`), [...new Set(addWarnings), ...warnings])] });
  await audit(ctx, interaction.guild, {
    action: "Zorunlu transfer",
    actorId: interaction.user.id,
    kind: "warning",
    lines: [`**Oyuncu:** ${player.gameName}${player.gameId} → **${target.name}** (transfer #${result.transfer.id})`, ...(result.release ? [`**Eski takım:** ${teamLite(ctx, result.release.teamId).name} (fesih #${result.release.id})`] : []), ...(reason ? [`**Sebep:** ${reason}`] : []), ...warnings.map((x) => `⚠️ ${x}`)],
  });
}

async function handleForcedReleaseButton(interaction: ButtonInteraction<"cached">, ctx: AppContext): Promise<void> {
  if (!(await requireRosterPermission(interaction, ctx))) return;
  await interaction.showModal(buildForcedReleaseModal());
}

async function handleForcedReleaseForm(interaction: ModalSubmitInteraction<"cached">, ctx: AppContext): Promise<void> {
  await interaction.deferReply(EPHEMERAL);
  const fail = (text: string) => interaction.editReply(msg.error(text, "Zorunlu fesih yapılamadı"));
  if (!(await requireRosterPermission(interaction, ctx))) return;
  const season = getCurrentSeason(ctx.db, interaction.guildId);
  if (!season) return void (await fail("Henüz sezon yok."));
  const picked = selectedPlayer(interaction, ctx);
  if ("error" in picked) return void (await fail(picked.error));
  const { player } = picked;
  const reason = interaction.fields.fields.has(TRANSFER_FIELDS.reason) ? interaction.fields.getTextInputValue(TRANSFER_FIELDS.reason).trim() || null : null;
  const membership = findActiveByPlayer(ctx.db, season.id, player.id);
  if (!membership) return void (await fail(`${playerLabel(player)} bu sezon bir takımda değil.`));
  const league = findLeagueForTeam(ctx.db, season.id, membership.application.id);

  let release;
  try {
    release = releaseMember(ctx.db, { leagueId: league?.id ?? null, seasonId: season.id, teamId: membership.application.id, playerId: player.id, kind: "forced", releasedBy: interaction.user.id, reason });
  } catch (err) {
    const text = transferErrorText(err);
    if (text) return void (await fail(text));
    throw err;
  }
  const team = teamLite(ctx, membership.application.id);
  log.info("Zorunlu fesih", { releaseId: release.id, teamId: team.id, playerId: player.id, by: interaction.user.id });
  const warnings = await teamRole(interaction.guild, team.id, team.roleId, player.discordUserId, "remove", `Zorunlu fesih #${release.id} (yetkili ${interaction.user.tag})`);
  const w = await postRelease(ctx, interaction.guild, league, release);
  if (w) warnings.push(w);
  await interaction.editReply({ embeds: [withWarnings(ui.success("Zorunlu fesih yapıldı", `${playerLabel(player)} **${team.name}** kadrosundan çıkarıldı; takım rolü alındı. Kadro: ${getRoster(ctx.db, team.id).length} kişi.`), warnings)] });
  await audit(ctx, interaction.guild, {
    action: "Zorunlu fesih",
    actorId: interaction.user.id,
    kind: "warning",
    lines: [`**Oyuncu:** ${player.gameName}${player.gameId} — **${team.name}** (fesih #${release.id})`, ...(reason ? [`**Sebep:** ${reason}`] : []), ...warnings.map((x) => `⚠️ ${x}`)],
  });
}
