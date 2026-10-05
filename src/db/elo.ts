// ELO / Ranked deposu (2026-09-21). İki sistem: ELO = rush (solo kuyruk 4v4, bot puana göre dengeli takım kurar), Ranked =
// r1v1..r4v4 (lobi kurup eşleşme, FACEIT usulü). Puan ORTAK (2026-09-26): `elo_ratings` içinde oyuncu başına tek satır
// (mode = RATING_MODE); hangi modu oynarsa oynasın aynı puan değişir. Kuyruk `elo_queue`, lobiler `elo_parties`,
// maçlar `elo_matches` + `elo_match_players`, cezalar `elo_penalties` (sisteme bağlı: yasak ve puan yalnızca o sistemde), sezon arşivi
// `elo_season_archive` (sisteme bağlı). Kurallar burada garanti edilir: oyuncu aynı anda tek kuyruk/lobi ve tek açık maç (iki sistemde
// birden maç oynanamaz); sonuç yalnızca 'open' maça bildirilir; kesinleşme tek işlemde puanları yazar.

import type { Database } from "./index.ts";
import { ALL_MODES, RANKED_MODES, RATING_MODE, RUSH_GOALKEEPERS, RUSH_SIZE, START_RATING, SYSTEMS, isRated, ratingDeltas, systemOf, type EloMode, type EloSystem, type Position, type RatedPlayer, type Team } from "../elo/rating.ts";

export interface EloRating {
  readonly playerId: number;
  readonly mode: EloMode;
  readonly rating: number;
  readonly matches: number;
  readonly wins: number;
  readonly losses: number;
  /** +n galibiyet serisi, −n mağlubiyet serisi */
  readonly streak: number;
  readonly best: number;
}

export interface QueueEntry {
  readonly playerId: number;
  readonly mode: EloMode;
  readonly position: Position | null;
  readonly partyId: number | null;
  readonly joinedAt: string;
}

export type PartyStatus = "open" | "searching" | "matched" | "closed";
export interface Party {
  readonly id: number;
  readonly mode: EloMode;
  readonly leaderPlayerId: number;
  readonly size: number;
  readonly status: PartyStatus;
  readonly messageId: string | null;
  readonly searchingSince: string | null;
  readonly createdAt: string;
}
export interface PartyMember {
  readonly partyId: number;
  readonly playerId: number;
  readonly accepted: boolean;
}

export type MatchStatus = "open" | "reported" | "final" | "cancelled";
export interface EloMatch {
  readonly id: number;
  readonly mode: EloMode;
  readonly status: MatchStatus;
  readonly hostPlayerId: number | null;
  readonly threadId: string | null;
  readonly cardMessageId: string | null;
  readonly redScore: number | null;
  readonly blueScore: number | null;
  readonly reportedBy: number | null;
  readonly reportedAt: string | null;
  readonly screenshotPath: string | null;
  readonly reportMessageId: string | null;
  readonly winner: Team | null;
  readonly decidedBy: string | null;
  readonly finalizedAt: string | null;
  readonly resultMessageId: string | null;
  readonly redPartyId: number | null;
  readonly bluePartyId: number | null;
  /** Maça özel 3 haneli oda şifresi (eski maçlarda yok) */
  readonly roomPassword: string | null;
  readonly createdAt: string;
}
export interface MatchPlayer {
  readonly matchId: number;
  readonly playerId: number;
  readonly team: Team;
  readonly position: Position | null;
  readonly ratingBefore: number;
  readonly ratingAfter: number | null;
  readonly vote: "confirm" | "dispute" | null;
}
export interface Penalty {
  readonly id: number;
  readonly playerId: number;
  /** Hangi sistemin cezası (yasak yalnızca o sistemde geçer) ve puanın düştüğü mod */
  readonly system: EloSystem;
  readonly mode: EloMode;
  readonly points: number;
  readonly banUntil: string | null;
  readonly reason: string;
  readonly issuedBy: string;
  readonly createdAt: string;
}

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";
const M_COLS = "id, mode, status, host_player_id, thread_id, card_message_id, red_score, blue_score, reported_by, reported_at, screenshot_path, report_message_id, winner, decided_by, finalized_at, result_message_id, red_party_id, blue_party_id, room_password, created_at";

interface MatchRow {
  id: number; mode: EloMode; status: MatchStatus; host_player_id: number | null; thread_id: string | null; card_message_id: string | null;
  red_score: number | null; blue_score: number | null; reported_by: number | null; reported_at: string | null; screenshot_path: string | null;
  report_message_id: string | null; winner: Team | null; decided_by: string | null; finalized_at: string | null; result_message_id: string | null;
  red_party_id: number | null; blue_party_id: number | null; room_password: string | null; created_at: string;
}
function toMatch(r: MatchRow): EloMatch {
  return {
    id: r.id, mode: r.mode, status: r.status, hostPlayerId: r.host_player_id, threadId: r.thread_id, cardMessageId: r.card_message_id,
    redScore: r.red_score, blueScore: r.blue_score, reportedBy: r.reported_by, reportedAt: r.reported_at, screenshotPath: r.screenshot_path,
    reportMessageId: r.report_message_id, winner: r.winner, decidedBy: r.decided_by, finalizedAt: r.finalized_at, resultMessageId: r.result_message_id,
    redPartyId: r.red_party_id, bluePartyId: r.blue_party_id, roomPassword: r.room_password, createdAt: r.created_at,
  };
}

export class EloError extends Error {
  override readonly name = "EloError";
  readonly code: "banned" | "in_queue" | "in_match" | "in_party" | "not_open" | "not_member" | "full" | "invalid";
  constructor(code: EloError["code"], message: string) {
    super(message);
    this.code = code;
  }
}

// ---------------------------------------------------------------- Puanlar

/** Oyuncunun ORTAK puanı (mod parametresi yalnızca dönen kaydın etiketi; puan her modda aynıdır). */
export function getRating(db: Database, playerId: number, mode: EloMode = RATING_MODE): EloRating {
  const row = db.prepare("SELECT rating, matches, wins, losses, streak, best FROM elo_ratings WHERE player_id = ? AND mode = ?").get(playerId, RATING_MODE) as
    | { rating: number; matches: number; wins: number; losses: number; streak: number; best: number }
    | undefined;
  return row ? { playerId, mode, ...row } : { playerId, mode, rating: START_RATING, matches: 0, wins: 0, losses: 0, streak: 0, best: START_RATING };
}

function ensureRating(db: Database, playerId: number): void {
  db.prepare("INSERT OR IGNORE INTO elo_ratings (player_id, mode) VALUES (?, ?)").run(playerId, RATING_MODE);
}

/** Ortak puan sıralaması (puan azalan; en az 1 maç oynamış olanlar). */
export function leaderboard(db: Database, mode: EloMode = RATING_MODE, limit = 10): Array<EloRating & { gameName: string; discordUserId: string }> {
  const rows = db
    .prepare(
      `SELECT r.player_id, r.rating, r.matches, r.wins, r.losses, r.streak, r.best, p.game_name, p.discord_user_id
       FROM elo_ratings r JOIN players p ON p.id = r.player_id
       WHERE r.mode = ? AND r.matches > 0 ORDER BY r.rating DESC, r.wins DESC, p.game_name LIMIT ?`,
    )
    .all(RATING_MODE, limit) as Array<{ player_id: number; rating: number; matches: number; wins: number; losses: number; streak: number; best: number; game_name: string; discord_user_id: string }>;
  return rows.map((r) => ({ playerId: r.player_id, mode, rating: r.rating, matches: r.matches, wins: r.wins, losses: r.losses, streak: r.streak, best: r.best, gameName: r.game_name, discordUserId: r.discord_user_id }));
}

/** Oyuncunun moddaki sırası (1 tabanlı; hiç maçı yoksa null). */
export function rankOf(db: Database, playerId: number, _mode: EloMode = RATING_MODE): number | null {
  const me = getRating(db, playerId);
  if (me.matches === 0) return null;
  const row = db.prepare("SELECT COUNT(*) AS n FROM elo_ratings WHERE mode = ? AND matches > 0 AND (rating > ? OR (rating = ? AND wins > ?))").get(RATING_MODE, me.rating, me.rating, me.wins) as { n: number };
  return row.n + 1;
}

/**
 * Yetkili cezası (sisteme bağlı): puan (negatif) ORTAK puandan düşer (`mode` kayıt içindir); yasak yalnızca o sistemde geçer.
 * ELO yasağı ELO kuyruğundan düşürür; Ranked yasağı oyuncunun açık/arayan lobisini kapatır (lobi dağılır) — "eşleşme arayamama"
 * cezası budur, `banHours` ile saat bazında verilir (ör. odaya gelmeyene 6 saat). Tek işlem.
 */
export function addPenalty(db: Database, input: { playerId: number; system: EloSystem; mode?: EloMode; points: number; banHours: number; reason: string; issuedBy: string }): Penalty {
  const mode: EloMode = input.system === "elo" ? "rush" : (input.mode ?? RANKED_MODES[0]!);
  if (systemOf(mode) !== input.system) throw new EloError("invalid", "Mod bu sisteme ait değil.");
  const banUntil = input.banHours > 0 ? new Date(Date.now() + input.banHours * 3_600_000).toISOString() : null;
  db.exec("BEGIN");
  try {
    ensureRating(db, input.playerId);
    if (input.points !== 0) db.prepare(`UPDATE elo_ratings SET rating = rating + ?, updated_at = ${NOW} WHERE player_id = ? AND mode = ?`).run(input.points, input.playerId, RATING_MODE);
    const r = db.prepare("INSERT INTO elo_penalties (player_id, system, mode, points, ban_until, reason, issued_by) VALUES (?, ?, ?, ?, ?, ?, ?)").run(input.playerId, input.system, mode, input.points, banUntil, input.reason, input.issuedBy);
    if (banUntil) {
      if (input.system === "elo") db.prepare("DELETE FROM elo_queue WHERE player_id = ? AND mode = 'rush'").run(input.playerId);
      else {
        const party = activePartyOf(db, input.playerId);
        if (party && party.status !== "matched") {
          db.prepare("UPDATE elo_parties SET status = 'closed' WHERE id = ?").run(party.id);
          db.prepare("DELETE FROM elo_queue WHERE party_id = ?").run(party.id);
        }
      }
    }
    db.exec("COMMIT");
    const row = db.prepare("SELECT id, player_id, system, mode, points, ban_until, reason, issued_by, created_at FROM elo_penalties WHERE id = ?").get(Number(r.lastInsertRowid)) as { id: number; player_id: number; system: EloSystem; mode: EloMode; points: number; ban_until: string | null; reason: string; issued_by: string; created_at: string };
    return { id: row.id, playerId: row.player_id, system: row.system, mode: row.mode, points: row.points, banUntil: row.ban_until, reason: row.reason, issuedBy: row.issued_by, createdAt: row.created_at };
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

/** Oyuncunun o sistemdeki yasağının bitişi (yoksa null). Yasaklar sisteme özeldir. */
export function banUntil(db: Database, playerId: number, system: EloSystem, now = new Date()): string | null {
  const row = db.prepare("SELECT MAX(ban_until) AS u FROM elo_penalties WHERE player_id = ? AND system = ? AND ban_until > ?").get(playerId, system, now.toISOString()) as { u: string | null };
  return row.u;
}

/** Bugün (UTC gün) o sistemde oynanan/açılan maç sayısı. Yalnızca bilgi amaçlı: günlük maç sınırı YOKTUR (kullanıcı kararı 2026-09-26). */
export function matchesToday(db: Database, playerId: number, system: EloSystem, now = new Date()): number {
  const day = now.toISOString().slice(0, 10);
  const modes = SYSTEMS[system].modes;
  const row = db
    .prepare(`SELECT COUNT(*) AS n FROM elo_match_players mp JOIN elo_matches m ON m.id = mp.match_id WHERE mp.player_id = ? AND m.status != 'cancelled' AND substr(m.created_at, 1, 10) = ? AND m.mode IN (${modes.map(() => "?").join(", ")})`)
    .get(playerId, day, ...modes) as { n: number };
  return row.n;
}

export function openMatchOf(db: Database, playerId: number): EloMatch | null {
  const row = db.prepare(`SELECT ${M_COLS} FROM elo_matches m WHERE status IN ('open', 'reported') AND EXISTS (SELECT 1 FROM elo_match_players mp WHERE mp.match_id = m.id AND mp.player_id = ?) ORDER BY id DESC LIMIT 1`).get(playerId) as MatchRow | undefined;
  return row ? toMatch(row) : null;
}

/** Kuyruğa / lobiye girmeye engel var mı? Yasak sisteme özel; açık maç / başka kuyruk-lobi engeli sistemler arası (aynı anda tek maç). Günlük maç sınırı yok. */
export function checkEligible(db: Database, playerId: number, system: EloSystem, opts: { allowQueue?: boolean; allowParty?: boolean } = {}, now = new Date()): void {
  const ban = banUntil(db, playerId, system, now);
  if (ban) throw new EloError("banned", `${SYSTEMS[system].label} yasağın var; bitiş: <t:${Math.floor(new Date(ban).getTime() / 1000)}:R>.`);
  const open = openMatchOf(db, playerId);
  if (open) throw new EloError("in_match", `Açık bir ${SYSTEMS[systemOf(open.mode)].label} maçın var (#${open.id}); önce sonucu kesinleşsin.`);
  if (!opts.allowQueue && db.prepare("SELECT 1 FROM elo_queue WHERE player_id = ?").get(playerId)) throw new EloError("in_queue", "Zaten bir kuyruktasın; önce çık.");
  if (!opts.allowParty && activePartyOf(db, playerId)) throw new EloError("in_party", "Zaten bir lobidesin; önce lobiden ayrıl.");
}

// ---------------------------------------------------------------- ELO kuyruğu

export function listQueue(db: Database, mode: EloMode): QueueEntry[] {
  const rows = db.prepare("SELECT player_id, mode, position, party_id, joined_at FROM elo_queue WHERE mode = ? ORDER BY joined_at, player_id").all(mode) as Array<{ player_id: number; mode: EloMode; position: Position | null; party_id: number | null; joined_at: string }>;
  return rows.map((r) => ({ playerId: r.player_id, mode: r.mode, position: r.position, partyId: r.party_id, joinedAt: r.joined_at }));
}

/**
 * ELO kuyruğuna gir (kullanıcı kararı 2026-09-26):
 * - Sırada olan mevkisini değiştiremez: kaleci hücuma (ya da tersi) geçmek için önce sıradan çıkar. Aynı mevkiye tekrar basmak
 *   "hâlâ buradayım" demektir (hareketsizlik süresi yenilenir).
 * - Sıra en fazla 8 kişi, en fazla 2 kaleci. Sıra doluyken hücum giremez; kaleci girerse (kaleci yeri varsa) EN SON giren hücumu
 *   sıradan çıkarıp yerine geçer (ör. 1 kaleci + 7 hücum doluyken). Çıkarılan oyuncu `bumped` olarak döner.
 */
export function joinRushQueue(db: Database, playerId: number, position: Position, now = new Date()): { queue: QueueEntry[]; bumped: number | null } {
  const existing = db.prepare("SELECT mode, position FROM elo_queue WHERE player_id = ?").get(playerId) as { mode: EloMode; position: Position | null } | undefined;
  if (existing && existing.mode !== "rush") throw new EloError("in_queue", "Başka bir kuyruktasın.");
  if (existing && existing.position !== position) {
    throw new EloError("in_queue", existing.position === "gk" ? "Kaleci olarak sıradasın; hücuma geçmek için önce sıradan çık." : "Hücum olarak sıradasın; kaleye geçmek için önce sıradan çık.");
  }
  checkEligible(db, playerId, "elo", { allowQueue: true }, now);
  if (existing) {
    db.prepare("UPDATE elo_queue SET joined_at = ? WHERE player_id = ?").run(now.toISOString(), playerId);
    return { queue: listQueue(db, "rush"), bumped: null };
  }
  let bumped: number | null = null;
  db.exec("BEGIN");
  try {
    const queue = listQueue(db, "rush");
    const gks = queue.filter((q) => q.position === "gk").length;
    if (position === "gk" && gks >= RUSH_GOALKEEPERS) throw new EloError("full", `Kaleci yeri dolu (${RUSH_GOALKEEPERS}/${RUSH_GOALKEEPERS}); hücum olarak girebilirsin.`);
    if (queue.length >= RUSH_SIZE) {
      if (position === "fw") throw new EloError("full", `Sıra dolu (${RUSH_SIZE}/${RUSH_SIZE}); yalnızca kaleci girebilir.`);
      const lastFw = queue.filter((q) => q.position === "fw").at(-1);
      if (!lastFw) throw new EloError("full", "Sıra dolu.");
      db.prepare("DELETE FROM elo_queue WHERE player_id = ?").run(lastFw.playerId);
      bumped = lastFw.playerId;
    }
    db.prepare("INSERT INTO elo_queue (player_id, mode, position, joined_at) VALUES (?, 'rush', ?, ?)").run(playerId, position, now.toISOString());
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  return { queue: listQueue(db, "rush"), bumped };
}

export function leaveQueue(db: Database, playerId: number): boolean {
  return db.prepare("DELETE FROM elo_queue WHERE player_id = ? AND party_id IS NULL").run(playerId).changes > 0;
}

/** Hareketsizlik: süresi dolan solo kuyruk kayıtları düşer; düşenlerin ID'leri döner. */
export function expireIdleQueue(db: Database, before: Date): number[] {
  const rows = db.prepare("SELECT player_id FROM elo_queue WHERE party_id IS NULL AND joined_at < ?").all(before.toISOString()) as Array<{ player_id: number }>;
  if (rows.length > 0) db.prepare("DELETE FROM elo_queue WHERE party_id IS NULL AND joined_at < ?").run(before.toISOString());
  return rows.map((r) => r.player_id);
}

// ---------------------------------------------------------------- Ranked lobileri

const P_COLS = "id, mode, leader_player_id, size, status, message_id, searching_since, created_at";
interface PartyRow { id: number; mode: EloMode; leader_player_id: number; size: number; status: PartyStatus; message_id: string | null; searching_since: string | null; created_at: string }
function toParty(r: PartyRow): Party {
  return { id: r.id, mode: r.mode, leaderPlayerId: r.leader_player_id, size: r.size, status: r.status, messageId: r.message_id, searchingSince: r.searching_since, createdAt: r.created_at };
}

export function findParty(db: Database, id: number): Party | null {
  const row = db.prepare(`SELECT ${P_COLS} FROM elo_parties WHERE id = ?`).get(id) as PartyRow | undefined;
  return row ? toParty(row) : null;
}

export function partyMembers(db: Database, partyId: number): PartyMember[] {
  const rows = db.prepare("SELECT party_id, player_id, accepted FROM elo_party_members WHERE party_id = ? ORDER BY rowid").all(partyId) as Array<{ party_id: number; player_id: number; accepted: number }>;
  return rows.map((r) => ({ partyId: r.party_id, playerId: r.player_id, accepted: r.accepted === 1 }));
}

/** Oyuncunun kapanmamış lobisi (üye ya da lider). */
export function activePartyOf(db: Database, playerId: number): Party | null {
  const row = db
    .prepare(`SELECT ${P_COLS} FROM elo_parties p WHERE p.status IN ('open', 'searching', 'matched') AND EXISTS (SELECT 1 FROM elo_party_members m WHERE m.party_id = p.id AND m.player_id = ?) ORDER BY p.id DESC LIMIT 1`)
    .get(playerId) as PartyRow | undefined;
  return row ? toParty(row) : null;
}

/** Lobi kur: lider + davetliler (kabul bekler). 1v1'de davetli yok. */
export function createParty(db: Database, mode: EloMode, size: number, leaderPlayerId: number, invitedPlayerIds: readonly number[], now = new Date()): Party {
  if (invitedPlayerIds.length !== size - 1 || new Set(invitedPlayerIds).size !== invitedPlayerIds.length || invitedPlayerIds.includes(leaderPlayerId)) {
    throw new EloError("invalid", `${size}v${size} lobisi için lider + ${size - 1} farklı oyuncu gerekir.`);
  }
  checkEligible(db, leaderPlayerId, "ranked", {}, now);
  for (const id of invitedPlayerIds) {
    if (activePartyOf(db, id)) throw new EloError("in_party", `Davet ettiğin oyunculardan biri zaten bir lobide (#${id}).`);
    if (banUntil(db, id, "ranked", now)) throw new EloError("banned", `Davet ettiğin oyunculardan birinin Ranked yasağı var (#${id}).`);
  }
  db.exec("BEGIN");
  try {
    const r = db.prepare("INSERT INTO elo_parties (mode, leader_player_id, size, status) VALUES (?, ?, ?, 'open')").run(mode, leaderPlayerId, size);
    const id = Number(r.lastInsertRowid);
    const ins = db.prepare("INSERT INTO elo_party_members (party_id, player_id, accepted) VALUES (?, ?, ?)");
    ins.run(id, leaderPlayerId, 1);
    for (const p of invitedPlayerIds) ins.run(id, p, 0);
    db.exec("COMMIT");
    return findParty(db, id)!;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

export function setPartyMessage(db: Database, partyId: number, messageId: string): void {
  db.prepare("UPDATE elo_parties SET message_id = ? WHERE id = ?").run(messageId, partyId);
}

/** Davetli kabul eder. Hepsi kabul edince lobi hazırdır (hâlâ 'open'; lider Eşleşme Ara der). */
export function acceptParty(db: Database, partyId: number, playerId: number): boolean {
  return db.prepare("UPDATE elo_party_members SET accepted = 1 WHERE party_id = ? AND player_id = ? AND accepted = 0 AND EXISTS (SELECT 1 FROM elo_parties WHERE id = ? AND status = 'open')").run(partyId, playerId, partyId).changes > 0;
}

export function partyReady(db: Database, partyId: number): boolean {
  const party = findParty(db, partyId);
  if (!party) return false;
  const members = partyMembers(db, partyId);
  return members.length === party.size && members.every((m) => m.accepted);
}

/** Lobiyi kapat (lider ya da yetkili; ayrılan üye de kapatır). Eşleşmiş lobide olmaz. */
export function closeParty(db: Database, partyId: number): boolean {
  db.exec("BEGIN");
  try {
    const r = db.prepare("UPDATE elo_parties SET status = 'closed' WHERE id = ? AND status IN ('open', 'searching')").run(partyId);
    if (r.changes > 0) db.prepare("DELETE FROM elo_queue WHERE party_id = ?").run(partyId);
    db.exec("COMMIT");
    return r.changes > 0;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

/** Eşleşme aramaya başla: hazır lobi → 'searching' + üyeler kuyruğa (party_id ile). */
export function startSearching(db: Database, partyId: number, now = new Date()): void {
  const party = findParty(db, partyId);
  if (!party || party.status !== "open") throw new EloError("not_open", "Lobi açık değil.");
  if (!partyReady(db, partyId)) throw new EloError("invalid", "Herkes kabul etmeden eşleşme aranamaz.");
  for (const m of partyMembers(db, partyId)) checkEligible(db, m.playerId, "ranked", { allowParty: true }, now);
  db.exec("BEGIN");
  try {
    db.prepare("UPDATE elo_parties SET status = 'searching', searching_since = ? WHERE id = ?").run(now.toISOString(), partyId);
    const ins = db.prepare("INSERT INTO elo_queue (player_id, mode, position, party_id, joined_at) VALUES (?, ?, NULL, ?, ?)");
    for (const m of partyMembers(db, partyId)) ins.run(m.playerId, party.mode, partyId, now.toISOString());
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

export function stopSearching(db: Database, partyId: number): boolean {
  db.exec("BEGIN");
  try {
    const r = db.prepare("UPDATE elo_parties SET status = 'open', searching_since = NULL WHERE id = ? AND status = 'searching'").run(partyId);
    if (r.changes > 0) db.prepare("DELETE FROM elo_queue WHERE party_id = ?").run(partyId);
    db.exec("COMMIT");
    return r.changes > 0;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

export function searchingParties(db: Database, mode: EloMode): Party[] {
  const rows = db.prepare(`SELECT ${P_COLS} FROM elo_parties WHERE mode = ? AND status = 'searching' ORDER BY searching_since, id`).all(mode) as unknown as PartyRow[];
  return rows.map(toParty);
}

export function partyAverage(db: Database, partyId: number, _mode: EloMode = RATING_MODE): number {
  const members = partyMembers(db, partyId);
  return members.length === 0 ? START_RATING : members.reduce((s, m) => s + getRating(db, m.playerId).rating, 0) / members.length;
}

// ---------------------------------------------------------------- Maçlar

export function findEloMatch(db: Database, id: number): EloMatch | null {
  const row = db.prepare(`SELECT ${M_COLS} FROM elo_matches WHERE id = ?`).get(id) as MatchRow | undefined;
  return row ? toMatch(row) : null;
}

export function matchPlayers(db: Database, matchId: number): MatchPlayer[] {
  const rows = db.prepare("SELECT match_id, player_id, team, position, rating_before, rating_after, vote FROM elo_match_players WHERE match_id = ? ORDER BY team, rowid").all(matchId) as Array<{ match_id: number; player_id: number; team: Team; position: Position | null; rating_before: number; rating_after: number | null; vote: "confirm" | "dispute" | null }>;
  return rows.map((r) => ({ matchId: r.match_id, playerId: r.player_id, team: r.team, position: r.position, ratingBefore: r.rating_before, ratingAfter: r.rating_after, vote: r.vote }));
}

export interface NewMatch {
  readonly mode: EloMode;
  readonly red: ReadonlyArray<{ playerId: number; position: Position | null }>;
  readonly blue: ReadonlyArray<{ playerId: number; position: Position | null }>;
  readonly hostPlayerId: number | null;
  readonly redPartyId?: number | null;
  readonly bluePartyId?: number | null;
}

/** Açık maçlarda kullanılmayan rastgele 3 haneli oda şifresi (100–999). */
export function pickRoomPassword(db: Database, random: () => number = Math.random): string {
  const used = new Set((db.prepare("SELECT room_password FROM elo_matches WHERE status IN ('open', 'reported') AND room_password IS NOT NULL").all() as Array<{ room_password: string }>).map((r) => r.room_password));
  for (let i = 0; i < 200; i++) {
    const pw = String(100 + Math.floor(random() * 900));
    if (!used.has(pw)) return pw;
  }
  for (let n = 100; n <= 999; n++) if (!used.has(String(n))) return String(n);
  return String(100 + Math.floor(random() * 900));
}

/** Maç açar: oyuncular kuyruktan çıkar, lobiler 'matched', puanlar (öncesi) ve oda şifresi kaydedilir. Tek işlem. */
export function createEloMatch(db: Database, input: NewMatch): EloMatch {
  db.exec("BEGIN");
  try {
    const r = db.prepare("INSERT INTO elo_matches (mode, status, host_player_id, red_party_id, blue_party_id, room_password) VALUES (?, 'open', ?, ?, ?, ?)").run(input.mode, input.hostPlayerId, input.redPartyId ?? null, input.bluePartyId ?? null, pickRoomPassword(db));
    const id = Number(r.lastInsertRowid);
    const ins = db.prepare("INSERT INTO elo_match_players (match_id, player_id, team, position, rating_before) VALUES (?, ?, ?, ?, ?)");
    for (const [team, list] of [["red", input.red], ["blue", input.blue]] as const) {
      for (const p of list) {
        ensureRating(db, p.playerId);
        ins.run(id, p.playerId, team, p.position, getRating(db, p.playerId).rating);
        db.prepare("DELETE FROM elo_queue WHERE player_id = ?").run(p.playerId);
      }
    }
    for (const pid of [input.redPartyId, input.bluePartyId]) if (pid) db.prepare("UPDATE elo_parties SET status = 'matched' WHERE id = ?").run(pid);
    db.exec("COMMIT");
    return findEloMatch(db, id)!;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

export function setMatchThread(db: Database, id: number, threadId: string | null, cardMessageId: string | null): void {
  db.prepare("UPDATE elo_matches SET thread_id = ?, card_message_id = ? WHERE id = ?").run(threadId, cardMessageId, id);
}

/** Sonuç bildirimi (maçtaki bir oyuncu): skor + SS; durum 'reported', oylar sıfırlanır. */
export function reportEloMatch(db: Database, id: number, by: number, redScore: number, blueScore: number, screenshotPath: string, now = new Date()): boolean {
  if (redScore === blueScore) throw new EloError("invalid", "Beraberlik olmaz (altın gol); kazananı yazın.");
  db.exec("BEGIN");
  try {
    const r = db
      .prepare(`UPDATE elo_matches SET status = 'reported', red_score = ?, blue_score = ?, reported_by = ?, reported_at = ?, screenshot_path = ? WHERE id = ? AND status IN ('open', 'reported')`)
      .run(redScore, blueScore, by, now.toISOString(), screenshotPath, id);
    if (r.changes > 0) {
      db.prepare("UPDATE elo_match_players SET vote = NULL WHERE match_id = ?").run(id);
      db.prepare("UPDATE elo_match_players SET vote = 'confirm' WHERE match_id = ? AND player_id = ?").run(id, by);
    }
    db.exec("COMMIT");
    return r.changes > 0;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

export function setReportMessage(db: Database, id: number, messageId: string): void {
  db.prepare("UPDATE elo_matches SET report_message_id = ? WHERE id = ?").run(messageId, id);
}

export function voteEloMatch(db: Database, id: number, playerId: number, vote: "confirm" | "dispute"): boolean {
  return db.prepare("UPDATE elo_match_players SET vote = ? WHERE match_id = ? AND player_id = ? AND EXISTS (SELECT 1 FROM elo_matches WHERE id = ? AND status = 'reported')").run(vote, id, playerId, id).changes > 0;
}

/** Bildirilen skora göre kazanan. */
export function reportedWinner(m: EloMatch): Team | null {
  if (m.redScore === null || m.blueScore === null) return null;
  return m.redScore > m.blueScore ? "red" : "blue";
}

/** Kesinleştir: puanlar tek işlemde yazılır (kazanan verilmezse bildirilen skor). Hazırlık Maçı puansızdır. */
export function finalizeEloMatch(db: Database, id: number, decidedBy: string, winner?: Team, now = new Date()): { match: EloMatch; deltas: Map<number, number> } | null {
  db.exec("BEGIN");
  try {
    const m = findEloMatch(db, id);
    if (!m || (m.status !== "reported" && m.status !== "open")) {
      db.exec("ROLLBACK");
      return null;
    }
    const w = winner ?? reportedWinner(m);
    if (!w) {
      db.exec("ROLLBACK");
      return null;
    }
    const players = matchPlayers(db, id);
    if (!isRated(m.mode)) {
      // Hazırlık Maçı: puan değişmez; maçtaki puan (önce = sonra) kayda geçer.
      for (const p of players) db.prepare("UPDATE elo_match_players SET rating_before = ?, rating_after = ? WHERE match_id = ? AND player_id = ?").run(getRating(db, p.playerId).rating, getRating(db, p.playerId).rating, id, p.playerId);
      db.prepare("UPDATE elo_matches SET status = 'final', winner = ?, decided_by = ?, finalized_at = ? WHERE id = ?").run(w, decidedBy, now.toISOString(), id);
      for (const pid of [m.redPartyId, m.bluePartyId]) if (pid) db.prepare("UPDATE elo_parties SET status = 'closed' WHERE id = ?").run(pid);
      db.exec("COMMIT");
      return { match: findEloMatch(db, id)!, deltas: new Map() };
    }
    const rated = (team: Team): RatedPlayer[] => players.filter((p) => p.team === team).map((p) => ({ playerId: p.playerId, rating: getRating(db, p.playerId).rating, matches: getRating(db, p.playerId).matches }));
    const deltas = ratingDeltas(rated("red"), rated("blue"), w);
    for (const p of players) {
      ensureRating(db, p.playerId);
      const cur = getRating(db, p.playerId);
      const d = deltas.get(p.playerId) ?? 0;
      const won = p.team === w;
      const after = cur.rating + d;
      db.prepare(
        `UPDATE elo_ratings SET rating = ?, matches = matches + 1, wins = wins + ?, losses = losses + ?, streak = ?, best = MAX(best, ?), updated_at = ${NOW}
         WHERE player_id = ? AND mode = ?`,
      ).run(after, won ? 1 : 0, won ? 0 : 1, won ? Math.max(1, cur.streak + 1) : Math.min(-1, cur.streak - 1), after, p.playerId, RATING_MODE);
      db.prepare("UPDATE elo_match_players SET rating_before = ?, rating_after = ? WHERE match_id = ? AND player_id = ?").run(cur.rating, after, id, p.playerId);
    }
    db.prepare("UPDATE elo_matches SET status = 'final', winner = ?, decided_by = ?, finalized_at = ? WHERE id = ?").run(w, decidedBy, now.toISOString(), id);
    for (const pid of [m.redPartyId, m.bluePartyId]) if (pid) db.prepare("UPDATE elo_parties SET status = 'closed' WHERE id = ?").run(pid);
    db.exec("COMMIT");
    return { match: findEloMatch(db, id)!, deltas };
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

/** İptal (yetkili): puan işlenmez; lobiler açığa döner. */
export function cancelEloMatch(db: Database, id: number, decidedBy: string, now = new Date()): boolean {
  db.exec("BEGIN");
  try {
    const m = findEloMatch(db, id);
    const r = db.prepare("UPDATE elo_matches SET status = 'cancelled', decided_by = ?, finalized_at = ? WHERE id = ? AND status IN ('open', 'reported')").run(decidedBy, now.toISOString(), id);
    if (r.changes > 0 && m) for (const pid of [m.redPartyId, m.bluePartyId]) if (pid) db.prepare("UPDATE elo_parties SET status = 'closed' WHERE id = ?").run(pid);
    db.exec("COMMIT");
    return r.changes > 0;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

export function setResultMessage(db: Database, id: number, messageId: string): void {
  db.prepare("UPDATE elo_matches SET result_message_id = ? WHERE id = ?").run(messageId, id);
}

/** Bildirilmiş ve itirazsız süre dolmuş maçlar (otomatik kesinleşme). */
export function listReportedBefore(db: Database, before: Date): EloMatch[] {
  const rows = db.prepare(`SELECT ${M_COLS} FROM elo_matches WHERE status = 'reported' AND reported_at < ? ORDER BY id`).all(before.toISOString()) as unknown as MatchRow[];
  return rows.map(toMatch);
}

/** Oyuncunun o sistemdeki son kesinleşmiş maçları (yeniden eskiye). */
export function recentMatchesOf(db: Database, playerId: number, system: EloSystem, limit = 5): Array<EloMatch & { team: Team; delta: number | null }> {
  const modes = SYSTEMS[system].modes;
  const rows = db
    .prepare(`SELECT ${M_COLS.split(", ").map((c) => `m.${c}`).join(", ")}, mp.team, mp.rating_before, mp.rating_after FROM elo_matches m JOIN elo_match_players mp ON mp.match_id = m.id WHERE mp.player_id = ? AND m.status = 'final' AND m.mode IN (${modes.map(() => "?").join(", ")}) ORDER BY m.id DESC LIMIT ?`)
    .all(playerId, ...modes, limit) as unknown as Array<MatchRow & { team: Team; rating_before: number; rating_after: number | null }>;
  return rows.map((r) => ({ ...toMatch(r), team: r.team, delta: r.rating_after === null ? null : r.rating_after - r.rating_before }));
}

/** Puan sezonunu sıfırla: puan ortak olduğu için ELO ve Ranked BİRLİKTE sıfırlanır; sıralama arşive (JSON), herkes 1000'e döner. */
export function resetEloSeason(db: Database, system: EloSystem, name: string, by: string): number {
  const rows = db.prepare("SELECT r.mode, r.player_id, p.game_name, r.rating, r.matches, r.wins, r.losses FROM elo_ratings r JOIN players p ON p.id = r.player_id WHERE r.matches > 0 ORDER BY r.rating DESC").all() as Array<Record<string, unknown>>;
  db.exec("BEGIN");
  try {
    db.prepare("INSERT INTO elo_season_archive (name, system, ratings_json, created_by) VALUES (?, ?, ?, ?)").run(name, system, JSON.stringify(rows), by);
    db.prepare("DELETE FROM elo_ratings").run();
    db.exec("COMMIT");
    return rows.length;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

/** En az 1 maç oynamış puan kaydı sayısı (sıfırlama onayında gösterilir; puan ortak olduğundan sistemden bağımsız). */
export function ratedCount(db: Database, _system?: EloSystem): number {
  return (db.prepare("SELECT COUNT(*) AS n FROM elo_ratings WHERE matches > 0").get() as { n: number }).n;
}

export { ALL_MODES };
