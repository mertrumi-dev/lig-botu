// Transfer akışının Discord'a dokunan kısmı: dönem aç/kapat mesajları, transfer/fesih mesajları, takım rolü ver/al.
// Veritabanı kararı her zaman önce yazılır; gönderim/rol hataları uyarı olarak döner, işlem geri alınmaz.

import type { Guild, Message, MessageCreateOptions, MessageEditOptions } from "discord.js";
import { findLeagueById, getLeagueTeamIds, setTransferWindow, type League } from "../db/leagues.ts";
import { findById } from "../db/players.ts";
import { findApplicationById, getRoster } from "../db/teams.ts";
import { findTransferById, listPendingTransfers, setReleaseMessageId, setTransferMessageId, type Release, type Transfer } from "../db/transfers.ts";
import type { AppContext } from "../discord/types.ts";
import { log } from "../logger.ts";
import { applyRoleChanges } from "../takim/roles.ts";
import { officialTransferPayload, releasePayload, transferPayload, windowClosedEditPayload, windowClosedPayload, windowOpenPayload } from "./images.ts";
import type { PlayerRef, TeamRefLite } from "./view.ts";

async function sendTo(guild: Guild, channelId: string | null, what: string, payload: MessageCreateOptions): Promise<{ message: Message | null; warning: string | null }> {
  if (!channelId) return { message: null, warning: `${what} kanalı ayarlı değil (lig kartı → Kanallar → Transfer kanalları).` };
  try {
    const channel = await guild.channels.fetch(channelId);
    if (!channel || !channel.isTextBased() || !channel.isSendable()) return { message: null, warning: `${what} kanalı bulunamadı ya da bot yazamıyor (<#${channelId}>).` };
    return { message: await channel.send(payload), warning: null };
  } catch (err) {
    log.error("Transfer mesajı gönderilemedi", { err, channelId, what });
    return { message: null, warning: `${what} kanalına yazılamadı (<#${channelId}>); izinleri kontrol edin.` };
  }
}

/** Gönderim içeriğini düzenleme içeriğine çevirir: eski embed ve ekli görsel kalkar, yenisi konur. */
function asEdit(p: MessageCreateOptions): MessageEditOptions {
  return { content: p.content ?? "", embeds: p.embeds ?? [], files: p.files ?? [], attachments: [], components: p.components ?? [] };
}

async function editIn(guild: Guild, channelId: string | null, messageId: string | null, payload: MessageEditOptions): Promise<void> {
  if (!channelId || !messageId) return;
  try {
    const channel = await guild.channels.fetch(channelId);
    if (!channel || !channel.isTextBased()) return;
    const message = await channel.messages.fetch(messageId);
    await message.edit(payload);
  } catch (err) {
    log.warn("Transfer mesajı düzenlenemedi", { err, channelId, messageId });
  }
}

function teamRoleIds(ctx: AppContext, leagueId: number): string[] {
  return getLeagueTeamIds(ctx.db, leagueId)
    .map((id) => findApplicationById(ctx.db, id)?.roleId ?? null)
    .filter((r): r is string => r !== null);
}

export function playerRef(ctx: AppContext, playerId: number): PlayerRef {
  const p = findById(ctx.db, playerId);
  return p ? { discordUserId: p.discordUserId, gameName: p.gameName, gameId: p.gameId } : { discordUserId: "0", gameName: `#${playerId}`, gameId: "" };
}

export function teamLite(ctx: AppContext, teamId: number): TeamRefLite {
  const app = findApplicationById(ctx.db, teamId);
  return { id: teamId, name: app?.name ?? `#${teamId}`, roleId: app?.roleId ?? null };
}

// ---------------------------------------------------------------- Dönem aç / kapat

export type WindowResult = { ok: true; warning: string | null } | { ok: false; error: string };

/** Transfer dönemini açar: önce kanala butonlu mesaj, sonra veritabanı (mesaj atılamazsa dönem açılmaz). */
export async function openTransferWindow(ctx: AppContext, guild: Guild, league: League, by: string): Promise<WindowResult> {
  if (league.status === "finished") return { ok: false, error: "Lig kapatılmış." };
  if (league.transferOpen) return { ok: false, error: "Transfer dönemi zaten açık." };
  if (!league.transferChannelId) return { ok: false, error: "Ligin transfer kanalı ayarlı değil (lig kartı → Kanallar → Transfer kanalları)." };
  const r = await sendTo(guild, league.transferChannelId, "Transfer", await windowOpenPayload(ctx, league, teamRoleIds(ctx, league.id)));
  if (!r.message) return { ok: false, error: r.warning ?? "Transfer kanalına yazılamadı." };
  if (!setTransferWindow(ctx.db, league.id, true, r.message.id)) {
    await r.message.delete().catch(() => null);
    return { ok: false, error: "Transfer dönemi az önce açılmış." };
  }
  log.info("Transfer dönemi açıldı", { leagueId: league.id, by, messageId: r.message.id });
  return { ok: true, warning: null };
}

/** Kapatır: bekleyen transfer varsa reddedilir; açılış mesajının butonları kalkar, kapanış mesajı düşer. */
export async function closeTransferWindow(ctx: AppContext, guild: Guild, league: League, by: string): Promise<WindowResult> {
  if (!league.transferOpen) return { ok: false, error: "Transfer dönemi açık değil." };
  const pending = listPendingTransfers(ctx.db, league.id);
  if (pending.length > 0) {
    const names = pending.map((t) => `• ${playerRef(ctx, t.playerId).gameName} → ${teamLite(ctx, t.teamId).name} (#${t.id})`);
    return { ok: false, error: [`**${pending.length} bekleyen transfer** var; dönem kapanmadan hepsi onaylanmalı ya da reddedilmeli:`, ...names].join("\n") };
  }
  if (!setTransferWindow(ctx.db, league.id, false)) return { ok: false, error: "Transfer dönemi az önce kapatılmış." };
  log.info("Transfer dönemi kapandı", { leagueId: league.id, by });
  await editIn(guild, league.transferChannelId, league.transferMessageId, await windowClosedEditPayload(ctx, league));
  const r = await sendTo(guild, league.transferChannelId, "Transfer", await windowClosedPayload(ctx, league, teamRoleIds(ctx, league.id)));
  return { ok: true, warning: r.warning };
}

// ---------------------------------------------------------------- Transfer mesajları

/** Yeni transfer talebi (ya da zorunlu transfer) kanala düşer; mesaj ID'si kayda yazılır. */
export async function postTransfer(ctx: AppContext, guild: Guild, league: League | null, transfer: Transfer, rosterSize?: number): Promise<string | null> {
  const payload = await transferPayload(ctx, guild, league, transfer, playerRef(ctx, transfer.playerId), teamLite(ctx, transfer.teamId), rosterSize);
  const r = await sendTo(guild, league?.transferChannelId ?? null, "Transfer", payload);
  if (r.message) setTransferMessageId(ctx.db, transfer.id, r.message.id);
  return r.warning;
}

/** Karar sonrası talep mesajı güncellenir (butonlar kalkar, durum satırı değişir). */
export async function refreshTransferMessage(ctx: AppContext, guild: Guild, transferId: number, rosterSize?: number): Promise<void> {
  const t = findTransferById(ctx.db, transferId);
  if (!t) return;
  const league = t.leagueId === null ? null : findLeagueById(ctx.db, t.leagueId);
  await editIn(guild, league?.transferChannelId ?? null, t.messageId, asEdit(await transferPayload(ctx, guild, league, t, playerRef(ctx, t.playerId), teamLite(ctx, t.teamId), rosterSize)));
}

/** Onaylanan (normal) transfer için transfer kanalına ayrı "RESMİ TRANSFER" görseli; uyarı metni döner. */
export async function postOfficialTransfer(ctx: AppContext, guild: Guild, transferId: number, rosterSize: number): Promise<string | null> {
  const t = findTransferById(ctx.db, transferId);
  if (!t || t.status !== "approved") return null;
  const league = t.leagueId === null ? null : findLeagueById(ctx.db, t.leagueId);
  const payload = await officialTransferPayload(ctx, league, t, playerRef(ctx, t.playerId), teamLite(ctx, t.teamId), rosterSize);
  if (!payload) return null;
  return (await sendTo(guild, league?.transferChannelId ?? null, "Transfer", payload)).warning;
}

/** Fesih mesajı: fesih kanalı, yoksa transfer kanalı. */
export async function postRelease(ctx: AppContext, guild: Guild, league: League | null, release: Release): Promise<string | null> {
  const payload = await releasePayload(ctx, guild, league, release, playerRef(ctx, release.playerId), teamLite(ctx, release.teamId), getRoster(ctx.db, release.teamId).length);
  const r = await sendTo(guild, league?.releaseChannelId ?? league?.transferChannelId ?? null, "Fesih", payload);
  if (r.message) setReleaseMessageId(ctx.db, release.id, r.message.id);
  return r.warning;
}

// ---------------------------------------------------------------- Roller

/** Takım rolünü ver/al; rol yoksa uyarı. */
export async function teamRole(guild: Guild, teamId: number, roleId: string | null, userId: string, op: "add" | "remove", reason: string): Promise<string[]> {
  if (!roleId) return [`Takım #${teamId} için takım rolü yok; rol ${op === "add" ? "verilemedi" : "alınamadı"}.`];
  return applyRoleChanges(guild, [{ userId, roleId, op, label: "takım rolü" }], reason);
}
