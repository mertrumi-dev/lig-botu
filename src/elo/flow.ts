// ELO ve Ranked akışlarının Discord'a dokunan kısmı: kuyruk mesajı, maç konusu, sonuç kartı, kesinleşme, liderlik tabloları,
// ranked eşleşme. İki sistem ayrı kanallara yazar (maç / sonuç / liderlik sisteme göre seçilir).
// Veritabanı kararı her zaman önce yazılır; gönderim hataları uyarı olarak döner / loga yazılır.

import { AttachmentBuilder, ChannelType, DiscordAPIError, ThreadAutoArchiveDuration, type Guild, type Message, type MessageCreateOptions, type MessageEditOptions, type ThreadChannel } from "discord.js";
import { existsSync } from "node:fs";
import {
  banUntil,
  cancelEloMatch,
  createEloMatch,
  expireIdleQueue,
  finalizeEloMatch,
  findEloMatch,
  findParty,
  getRating,
  leaderboard,
  listQueue,
  listReportedBefore,
  matchPlayers,
  matchesToday,
  partyAverage,
  partyMembers,
  rankOf,
  recentMatchesOf,
  searchingParties,
  setMatchThread,
  setReportMessage,
  setResultMessage,
  type EloMatch,
  type MatchPlayer,
  type Party,
} from "../db/elo.ts";
import { findById } from "../db/players.ts";
import { getGuildSettings, setGuildSetting, type GuildSettings } from "../db/settings.ts";
import type { AppContext } from "../discord/types.ts";
import { log } from "../logger.ts";
import { uploadAbsolutePath } from "../storage/uploads.ts";
import { CONFIRMS_TO_FINAL, LOBBY_MODES, MODES, roomName, QUEUE_IDLE_MS, isRated, REPORT_AUTO_FINAL_MS, RUSH_GOALKEEPERS, RUSH_SIZE, SYSTEMS, SYSTEM_KEYS, balancedTeams, matchRange, systemOf, type EloMode, type EloSystem, type Team } from "./rating.ts";
import { cancelledPayload, leaderboardPayload, lobbyPayload, matchCardPayload, rankedPanelPayload, resultPayload, rushQueuePayload, scrimPanelPayload } from "./images.ts";
import {
  buildReportCard,
  screenshotName,
  type MatchView,
  type PlayerLite,
  type ProfileView,
  type ReportView,
} from "./view.ts";

// ---------------------------------------------------------------- Yardımcılar

/** Sistemin kanalları: ELO → elo*; Ranked → ranked*. Ayrı sistemler, ayrı kanallar. */
export function systemChannels(settings: GuildSettings, system: EloSystem): { match: string | null; results: string | null; leaderboard: string | null; leaderboardKey: "eloLeaderboardMessageId" | "rankedLeaderboardMessageId" } {
  return system === "elo"
    ? { match: settings.eloMatchChannelId, results: settings.eloResultsChannelId, leaderboard: settings.eloLeaderboardChannelId, leaderboardKey: "eloLeaderboardMessageId" }
    : { match: settings.rankedMatchChannelId, results: settings.rankedResultsChannelId, leaderboard: settings.rankedLeaderboardChannelId, leaderboardKey: "rankedLeaderboardMessageId" };
}

/** Maçın kanalları: Hazırlık Maçı tek kanaldan yürür (maç konusu + sonuç; liderlik yok), diğerleri sistemin kanalları. */
export function modeChannels(settings: GuildSettings, mode: EloMode): { match: string | null; results: string | null; label: string } {
  if (!isRated(mode)) return { match: settings.scrimChannelId, results: settings.scrimChannelId, label: "Hazırlık maçı" };
  const c = systemChannels(settings, systemOf(mode));
  return { match: c.match, results: c.results, label: SYSTEMS[systemOf(mode)].label };
}

/** Lobi kartlarının kanalı: Hazırlık Maçı → Hazırlık maçı kanalı, Ranked → Ranked lobi kanalı. */
export function lobbyChannelOf(settings: GuildSettings, mode: EloMode): string | null {
  return isRated(mode) ? settings.rankedChannelId : settings.scrimChannelId;
}

/** `/elo` ve `/rank` kartının verisi: ortak puan (tek satır), sıra, sistemin son maçları, yasak ve bugünkü maç sayısı (bilgi). */
export function profileView(ctx: AppContext, system: EloSystem, playerId: number): ProfileView {
  const modes = SYSTEMS[system].modes;
  return {
    system,
    player: playerLite(ctx, playerId, modes[0]!),
    ratings: [{ ...getRating(ctx.db, playerId), rank: rankOf(ctx.db, playerId) }],
    recent: recentMatchesOf(ctx.db, playerId, system, 5).map((r) => ({ match: r, team: r.team, delta: r.delta })),
    banUntil: banUntil(ctx.db, playerId, system),
    today: matchesToday(ctx.db, playerId, system),
  };
}

export function playerLite(ctx: AppContext, playerId: number, mode: EloMode, position: "gk" | "fw" | null = null): PlayerLite {
  const p = findById(ctx.db, playerId);
  return { playerId, discordUserId: p?.discordUserId ?? "0", gameName: p?.gameName ?? `#${playerId}`, rating: getRating(ctx.db, playerId, mode).rating, position };
}

export function matchView(ctx: AppContext, m: EloMatch): MatchView & { players: MatchPlayer[] } {
  const players = matchPlayers(ctx.db, m.id);
  const lite = (p: MatchPlayer) => ({ ...playerLite(ctx, p.playerId, m.mode, p.position), rating: p.ratingAfter ?? p.ratingBefore });
  return {
    match: m,
    red: players.filter((p) => p.team === "red").map(lite),
    blue: players.filter((p) => p.team === "blue").map(lite),
    host: m.hostPlayerId === null ? null : playerLite(ctx, m.hostPlayerId, m.mode),
    players,
  };
}

/** Discord'un hata kodu ve kısa açıklaması; uyarıda gösterilir ki sebep log'a bakmadan görülsün. (saf) */
export function errorReason(err: unknown): string {
  if (err instanceof DiscordAPIError) return `Discord ${err.code}: ${err.message}`.slice(0, 200);
  if (err instanceof Error) return err.message.slice(0, 200);
  return String(err).slice(0, 200);
}

async function sendTo(guild: Guild, channelId: string | null, what: string, payload: MessageCreateOptions): Promise<{ message: Message | null; warning: string | null }> {
  if (!channelId) return { message: null, warning: `${what} kanalı ayarlı değil (yetkili paneli → Kanal Ayarla).` };
  try {
    const channel = await guild.channels.fetch(channelId);
    if (!channel || !channel.isTextBased() || !channel.isSendable()) return { message: null, warning: `${what} kanalı bulunamadı ya da bot yazamıyor (<#${channelId}>).` };
    return { message: await channel.send(payload), warning: null };
  } catch (err) {
    log.error("ELO mesajı gönderilemedi", { err, channelId, what });
    return { message: null, warning: `${what} kanalına yazılamadı (<#${channelId}>): ${errorReason(err)}` };
  }
}

async function editIn(guild: Guild, channelId: string | null, messageId: string | null, payload: MessageEditOptions): Promise<boolean> {
  if (!channelId || !messageId) return false;
  try {
    const channel = await guild.channels.fetch(channelId);
    if (!channel || !channel.isTextBased()) return false;
    const message = await channel.messages.fetch(messageId);
    await message.edit(payload);
    return true;
  } catch (err) {
    log.warn("ELO mesajı düzenlenemedi", { err, channelId, messageId });
    return false;
  }
}

/** Sabit mesaj: varsa düzenle, yoksa at ve ID'yi ayara yaz. */
async function upsertPinned(ctx: AppContext, guild: Guild, channelId: string | null, messageKey: "eloQueueMessageId" | "rankedMessageId" | "scrimMessageId" | "eloLeaderboardMessageId" | "rankedLeaderboardMessageId", payload: MessageCreateOptions & MessageEditOptions, what: string): Promise<string | null> {
  const settings = getGuildSettings(ctx.db, guild.id);
  if (await editIn(guild, channelId, settings[messageKey], payload)) return null;
  const r = await sendTo(guild, channelId, what, payload);
  if (!r.message) return r.warning;
  setGuildSetting(ctx.db, guild.id, messageKey, r.message.id);
  await r.message.pin().catch(() => null);
  return null;
}

// ---------------------------------------------------------------- ELO kuyruğu

export function rushQueueLite(ctx: AppContext): PlayerLite[] {
  return listQueue(ctx.db, "rush").map((q) => playerLite(ctx, q.playerId, "rush", q.position));
}

export async function refreshRushQueue(ctx: AppContext, guild: Guild): Promise<string | null> {
  const settings = getGuildSettings(ctx.db, guild.id);
  return upsertPinned(ctx, guild, settings.eloQueueChannelId, "eloQueueMessageId", await rushQueuePayload(rushQueueLite(ctx)), "ELO kuyruk");
}

/** Ranked lobi kanalındaki sabit panel: varsa düzenlenir, yoksa atılıp sabitlenir. Uyarı metni döner (null → tamam). */
export async function refreshRankedPanel(ctx: AppContext, guild: Guild): Promise<string | null> {
  const settings = getGuildSettings(ctx.db, guild.id);
  if (!settings.rankedChannelId) return "Ranked lobi kanalı ayarlı değil (Kanal Ayarla → Ranked kanalları).";
  return upsertPinned(ctx, guild, settings.rankedChannelId, "rankedMessageId", await rankedPanelPayload(), "Ranked paneli");
}

/** Hazırlık maçı kanalındaki sabit panel (4v4 lobi kur). Kanal ayarlı değilse uyarı. */
export async function refreshScrimPanel(ctx: AppContext, guild: Guild): Promise<string | null> {
  const settings = getGuildSettings(ctx.db, guild.id);
  if (!settings.scrimChannelId) return "Hazırlık maçı kanalı ayarlı değil (Kanal Ayarla → Ranked kanalları).";
  return upsertPinned(ctx, guild, settings.scrimChannelId, "scrimMessageId", await scrimPanelPayload(), "Hazırlık maçı paneli");
}

/** Kuyruk dolduysa (8 kişi, 2 kaleci) maçı kurar; kurulduysa maç döner. */
export async function tryStartRush(ctx: AppContext, guild: Guild): Promise<EloMatch | null> {
  const queue = listQueue(ctx.db, "rush");
  if (queue.length < RUSH_SIZE) return null;
  const gks = queue.filter((q) => q.position === "gk");
  if (gks.length !== RUSH_GOALKEEPERS) return null;
  // İlk 8 (2 kaleci + 6 hücum, giriş sırasına göre).
  const fws = queue.filter((q) => q.position === "fw").slice(0, RUSH_SIZE - RUSH_GOALKEEPERS);
  if (fws.length < RUSH_SIZE - RUSH_GOALKEEPERS) return null;
  const chosen = [...gks.slice(0, RUSH_GOALKEEPERS), ...fws];
  const rated = chosen.map((q) => ({ playerId: q.playerId, rating: getRating(ctx.db, q.playerId, "rush").rating, matches: getRating(ctx.db, q.playerId, "rush").matches, position: q.position! }));
  const { red, blue } = balancedTeams(rated);
  const pos = (id: number) => chosen.find((q) => q.playerId === id)?.position ?? null;
  const host = chosen[Math.floor(Math.random() * chosen.length)]!.playerId;
  const match = createEloMatch(ctx.db, { mode: "rush", red: red.map((id) => ({ playerId: id, position: pos(id) })), blue: blue.map((id) => ({ playerId: id, position: pos(id) })), hostPlayerId: host });
  log.info("ELO maçı kuruldu", { matchId: match.id, red, blue, host });
  await openMatchThread(ctx, guild, match);
  await refreshRushQueue(ctx, guild);
  return match;
}

// ---------------------------------------------------------------- Maç konusu / sonuç

export async function openMatchThread(ctx: AppContext, guild: Guild, m: EloMatch): Promise<string | null> {
  const system = systemOf(m.mode);
  const chans = modeChannels(getGuildSettings(ctx.db, guild.id), m.mode);
  if (!chans.match) return `${chans.label} kanalı ayarlı değil; maç kartı atılamadı.`;
  const payload = await matchCardPayload(matchView(ctx, m));
  try {
    const channel = await guild.channels.fetch(chans.match);
    if (!channel || channel.type !== ChannelType.GuildText) return `${chans.label} kanalı metin kanalı değil.`;
    try {
      const thread = await channel.threads.create({ name: `${m.mode === "rush" ? "ELO" : MODES[m.mode].label} · ${roomName(m.id)}`.slice(0, 100), autoArchiveDuration: ThreadAutoArchiveDuration.OneDay, reason: `ELO maçı #${m.id}` });
      const card = await thread.send(payload);
      setMatchThread(ctx.db, m.id, thread.id, card.id);
      return null;
    } catch (err) {
      log.warn("Maç konusu açılamadı; kanala yazılıyor", { err, matchId: m.id, system });
      const sent = await channel.send(payload);
      setMatchThread(ctx.db, m.id, null, sent.id);
      return "Maç konusu açılamadı (izin); kart kanala yazıldı.";
    }
  } catch (err) {
    log.error("Maç kartı gönderilemedi", { err, matchId: m.id, system });
    return "Maç kartı gönderilemedi.";
  }
}

/** Maçın konuşma yeri: konu, yoksa sistemin maç kanalı. */
async function matchChannel(ctx: AppContext, guild: Guild, m: EloMatch) {
  const chans = modeChannels(getGuildSettings(ctx.db, guild.id), m.mode);
  if (m.threadId) {
    const thread = await guild.channels.fetch(m.threadId).catch(() => null);
    if (thread?.isThread()) {
      if (thread.archived) await thread.setArchived(false).catch(() => null);
      return thread;
    }
  }
  if (!chans.match) return null;
  const ch = await guild.channels.fetch(chans.match).catch(() => null);
  return ch && ch.isTextBased() && ch.isSendable() ? ch : null;
}

function screenshotFiles(ctx: AppContext, m: EloMatch): AttachmentBuilder[] {
  if (!m.screenshotPath) return [];
  const path = uploadAbsolutePath(ctx.config.dataDir, m.screenshotPath);
  return existsSync(path) ? [new AttachmentBuilder(path, { name: screenshotName(m) })] : [];
}

/** Sonuç bildirildi: konuya onay kartı (yeni bildirimde eski kart butonsuz kalır). */
export async function postReportCard(ctx: AppContext, guild: Guild, matchId: number): Promise<string | null> {
  const m = findEloMatch(ctx.db, matchId);
  if (!m) return "Maç bulunamadı.";
  const v = matchView(ctx, m);
  const reporter = m.reportedBy === null ? null : playerLite(ctx, m.reportedBy, m.mode);
  const view: ReportView = { ...v, reporter };
  const ch = await matchChannel(ctx, guild, m);
  if (!ch) return "Maç kanalı ayarlı değil; onay kartı atılamadı.";
  if (m.reportMessageId) await editIn(guild, ch.id, m.reportMessageId, { components: [] });
  try {
    const sent = await ch.send({ ...buildReportCard(view), files: screenshotFiles(ctx, m) });
    setReportMessage(ctx.db, m.id, sent.id);
    return null;
  } catch (err) {
    log.error("ELO onay kartı gönderilemedi", { err, matchId });
    return "Onay kartı gönderilemedi.";
  }
}

export async function refreshReportCard(ctx: AppContext, guild: Guild, matchId: number): Promise<void> {
  const m = findEloMatch(ctx.db, matchId);
  if (!m || !m.reportMessageId) return;
  const ch = await matchChannel(ctx, guild, m);
  if (!ch) return;
  const v = matchView(ctx, m);
  const view: ReportView = { ...v, reporter: m.reportedBy === null ? null : playerLite(ctx, m.reportedBy, m.mode) };
  const payload = m.status === "reported" ? buildReportCard(view) : { ...buildReportCard(view), components: [] };
  await editIn(guild, ch.id, m.reportMessageId, payload);
}

/** Onay sayısına göre kesinleştir (rakip takımdan CONFIRMS_TO_FINAL onay, itiraz yok). */
export function shouldAutoFinalize(m: EloMatch, players: readonly MatchPlayer[], now: Date): boolean {
  if (m.status !== "reported" || m.reportedBy === null) return false;
  if (players.some((p) => p.vote === "dispute")) return false;
  const reporterTeam = players.find((p) => p.playerId === m.reportedBy)?.team;
  const opponentConfirms = players.filter((p) => p.team !== reporterTeam && p.vote === "confirm").length;
  if (opponentConfirms >= CONFIRMS_TO_FINAL) return true;
  return m.reportedAt !== null && now.getTime() - new Date(m.reportedAt).getTime() >= REPORT_AUTO_FINAL_MS;
}

/** Kesinleştir: puanlar yazılır, konuya ve SİSTEMİN sonuç kanalına sonuç, sistemin liderlik tablosu yenilenir (Hazırlık Maçı: puansız, kendi kanalına). */
export async function finalizeAndAnnounce(ctx: AppContext, guild: Guild, matchId: number, decidedBy: string | null, winner?: Team): Promise<{ ok: boolean; warning: string | null }> {
  const r = finalizeEloMatch(ctx.db, matchId, decidedBy ?? "auto", winner);
  if (!r) return { ok: false, warning: null };
  const system = systemOf(r.match.mode);
  log.info("Maç kesinleşti", { matchId, system, winner: r.match.winner, decidedBy, deltas: [...r.deltas] });
  const v = matchView(ctx, r.match);
  const payload = await resultPayload(ctx, guild, v, v.players, decidedBy, decidedBy === null);
  const warnings: string[] = [];
  await refreshReportCard(ctx, guild, matchId);
  const ch = await matchChannel(ctx, guild, r.match);
  if (ch) {
    await ch.send(payload).catch((err: unknown) => log.warn("Sonuç konuya yazılamadı", { err, matchId }));
    if (ch.isThread()) await closeMatchThread(ch, r.match);
  }
  const chans = modeChannels(getGuildSettings(ctx.db, guild.id), r.match.mode);
  const res = await sendTo(guild, chans.results, `${chans.label} sonuç`, payload);
  if (res.message) setResultMessage(ctx.db, matchId, res.message.id);
  else if (res.warning) warnings.push(res.warning);
  if (isRated(r.match.mode)) {
    const lb = await refreshLeaderboard(ctx, guild, system);
    if (lb) warnings.push(lb);
  }
  // Ranked: eşleşen lobilerin kartları "kapandı" durumuna geçsin (iptaldeki gibi).
  for (const pid of [r.match.redPartyId, r.match.bluePartyId]) if (pid) await refreshLobbyCard(ctx, guild, pid);
  return { ok: true, warning: warnings.join(" · ") || null };
}

/** Ranked (Hazırlık dahil) maç konusu silinmeden önce beklenen süre: konudaki butona basanın cevabı yerine ulaşsın. */
export const RANKED_THREAD_DELETE_MS = 10_000;

/**
 * Biten maçın konusu: önce arşivlenir. Ranked'da (kullanıcı kararı 2026-10-06) kısa süre sonra silinir; sonuç, sistemin sonuç
 * kanalında kalır. Bot bu arada yeniden başlarsa konu yalnızca arşivli kalır. ELO konuları arşivde kalır.
 */
export async function closeMatchThread(thread: ThreadChannel, m: EloMatch): Promise<void> {
  await thread.setArchived(true).catch(() => null);
  if (systemOf(m.mode) !== "ranked") return;
  setTimeout(() => {
    thread.delete(`Ranked maç #${m.id} bitti`).catch((err: unknown) => log.warn("Ranked maç konusu silinemedi", { err, matchId: m.id }));
  }, RANKED_THREAD_DELETE_MS).unref();
}

export async function cancelAndAnnounce(ctx: AppContext, guild: Guild, matchId: number, by: string): Promise<boolean> {
  const m = findEloMatch(ctx.db, matchId);
  if (!m || !cancelEloMatch(ctx.db, matchId, by)) return false;
  log.info("Maç iptal edildi", { matchId, system: systemOf(m.mode), by });
  await refreshReportCard(ctx, guild, matchId);
  const ch = await matchChannel(ctx, guild, m);
  if (ch) {
    if (m.cardMessageId) await editIn(guild, ch.id, m.cardMessageId, { components: [] });
    await ch.send(await cancelledPayload(ctx, guild, m, by)).catch(() => null);
    if (ch.isThread()) await closeMatchThread(ch, m);
  }
  for (const pid of [m.redPartyId, m.bluePartyId]) if (pid) await refreshLobbyCard(ctx, guild, pid);
  return true;
}

/** Her dakika: itirazsız süresi dolan bildirimler kesinleşir; hareketsiz kuyruk düşer; ranked eşleşme denenir. */
export async function runEloTicks(ctx: AppContext, guild: Guild, now = new Date()): Promise<void> {
  for (const m of listReportedBefore(ctx.db, new Date(now.getTime() - REPORT_AUTO_FINAL_MS))) {
    if (shouldAutoFinalize(m, matchPlayers(ctx.db, m.id), now)) await finalizeAndAnnounce(ctx, guild, m.id, null);
  }
  const dropped = expireIdleQueue(ctx.db, new Date(now.getTime() - QUEUE_IDLE_MS));
  if (dropped.length > 0) {
    log.info("ELO kuyruğu: hareketsiz oyuncular düştü", { dropped });
    await refreshRushQueue(ctx, guild);
  }
  for (const mode of LOBBY_MODES) await tryMatchParties(ctx, guild, mode, now);
}

// ---------------------------------------------------------------- Liderlik tablosu

/** Sistemin sabit liderlik mesajı (puan ortak: iki sistemde de aynı ilk 15). Kanal ayarlı değilse sessizce atlanır. */
export async function refreshLeaderboard(ctx: AppContext, guild: Guild, system: EloSystem): Promise<string | null> {
  const chans = systemChannels(getGuildSettings(ctx.db, guild.id), system);
  if (!chans.leaderboard) return null;
  return upsertPinned(ctx, guild, chans.leaderboard, chans.leaderboardKey, await leaderboardPayload(system, leaderboard(ctx.db, undefined, 15)), `${SYSTEMS[system].label} liderlik`);
}

export async function refreshLeaderboards(ctx: AppContext, guild: Guild): Promise<string[]> {
  const warnings: string[] = [];
  for (const system of SYSTEM_KEYS) {
    const w = await refreshLeaderboard(ctx, guild, system);
    if (w) warnings.push(w);
  }
  return warnings;
}

// ---------------------------------------------------------------- Ranked lobileri

export async function postLobbyCard(ctx: AppContext, guild: Guild, party: Party): Promise<{ messageId: string | null; warning: string | null }> {
  const settings = getGuildSettings(ctx.db, guild.id);
  const r = await sendTo(guild, lobbyChannelOf(settings, party.mode), isRated(party.mode) ? "Ranked lobi" : "Hazırlık maçı", await lobbyPayload(lobbyView(ctx, party)));
  return { messageId: r.message?.id ?? null, warning: r.warning };
}

export function lobbyView(ctx: AppContext, party: Party) {
  const members = partyMembers(ctx.db, party.id).map((m) => ({ ...m, ...playerLite(ctx, m.playerId, party.mode) }));
  const mins = party.searchingSince ? (Date.now() - new Date(party.searchingSince).getTime()) / 60_000 : 0;
  return { party, members, ...(party.status === "searching" ? { searchingRange: matchRange(mins) } : {}) };
}

export async function refreshLobbyCard(ctx: AppContext, guild: Guild, partyId: number): Promise<void> {
  const party = findParty(ctx.db, partyId);
  const settings = getGuildSettings(ctx.db, guild.id);
  if (!party || !party.messageId) return;
  await editIn(guild, lobbyChannelOf(settings, party.mode), party.messageId, await lobbyPayload(lobbyView(ctx, party)));
}

/** Aynı moddaki arayan lobilerden puanı en yakın çifti eşleştirir (aralık bekledikçe genişler). */
export async function tryMatchParties(ctx: AppContext, guild: Guild, mode: EloMode, now = new Date()): Promise<EloMatch | null> {
  const parties = searchingParties(ctx.db, mode);
  if (parties.length < 2) return null;
  const avg = new Map(parties.map((p) => [p.id, partyAverage(ctx.db, p.id, mode)]));
  const range = (p: Party) => matchRange(p.searchingSince ? (now.getTime() - new Date(p.searchingSince).getTime()) / 60_000 : 0);
  let best: { a: Party; b: Party; diff: number } | null = null;
  for (let i = 0; i < parties.length; i++) {
    for (let j = i + 1; j < parties.length; j++) {
      const a = parties[i]!;
      const b = parties[j]!;
      const diff = Math.abs(avg.get(a.id)! - avg.get(b.id)!);
      if (diff > Math.max(range(a), range(b))) continue;
      if (!best || diff < best.diff) best = { a, b, diff };
    }
  }
  if (!best) return null;
  const members = (p: Party) => partyMembers(ctx.db, p.id).map((m) => ({ playerId: m.playerId, position: null }));
  const redMembers = members(best.a);
  const host = redMembers[0]?.playerId ?? null;
  const match = createEloMatch(ctx.db, { mode, red: redMembers, blue: members(best.b), hostPlayerId: host, redPartyId: best.a.id, bluePartyId: best.b.id });
  log.info("Ranked eşleşme", { matchId: match.id, mode, red: best.a.id, blue: best.b.id, diff: best.diff });
  await openMatchThread(ctx, guild, match);
  await refreshLobbyCard(ctx, guild, best.a.id);
  await refreshLobbyCard(ctx, guild, best.b.id);
  return match;
}
