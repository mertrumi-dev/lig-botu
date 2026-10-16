// 1v1 turnuva veritabanı (kullanıcı isteği 2026-10-09). Turnuva → başvurular (oyuncu kaydına bağlı) → eleme maçları.
// Derece saklanmaz; maçlardan hesaplanır (src/turnuva/bracket.ts placementOf). Tur ilerletme ve kesinleştirme tek işlemde.
// Durum: open (başvuru açık) → closed (başvuru kapandı) → running (kura çekildi) → finished; kura öncesi cancelled olabilir.

import { drawFirstRound, nextRoundSlots, PLAYERS_MAX, PLAYERS_MIN, roundCount, type FirstRoundSlot } from "../turnuva/bracket.ts";
import type { Rng } from "../kupa/format.ts";
import type { Database } from "./index.ts";

/** Kullanıcıya gösterilecek beklenen hata. */
export class TurnuvaError extends Error {}

export type TournamentStatus = "open" | "closed" | "running" | "finished" | "cancelled";

export interface Tournament {
  readonly id: number;
  readonly guildId: string;
  readonly seasonId: number | null;
  readonly name: string;
  readonly status: TournamentStatus;
  readonly applyChannelId: string | null;
  readonly fixtureChannelId: string | null;
  readonly matchChannelId: string | null;
  readonly applyMessageId: string | null;
  readonly bracketMessageId: string | null;
  readonly totalRounds: number;
  readonly currentRound: number;
  readonly championPlayerId: number | null;
  readonly createdAt: string;
  readonly startedAt: string | null;
  readonly finishedAt: string | null;
}

interface TRow {
  id: number;
  guild_id: string;
  season_id: number | null;
  name: string;
  status: TournamentStatus;
  apply_channel_id: string | null;
  fixture_channel_id: string | null;
  match_channel_id: string | null;
  apply_message_id: string | null;
  bracket_message_id: string | null;
  total_rounds: number;
  current_round: number;
  champion_player_id: number | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
}

const toTournament = (r: TRow): Tournament => ({
  id: r.id,
  guildId: r.guild_id,
  seasonId: r.season_id,
  name: r.name,
  status: r.status,
  applyChannelId: r.apply_channel_id,
  fixtureChannelId: r.fixture_channel_id,
  matchChannelId: r.match_channel_id,
  applyMessageId: r.apply_message_id,
  bracketMessageId: r.bracket_message_id,
  totalRounds: r.total_rounds,
  currentRound: r.current_round,
  championPlayerId: r.champion_player_id,
  createdAt: r.created_at,
  startedAt: r.started_at,
  finishedAt: r.finished_at,
});

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

export const NAME_MAX = 40;

export interface TournamentChannels {
  readonly applyChannelId: string;
  readonly fixtureChannelId: string;
  readonly matchChannelId: string;
}

export function createTournament(db: Database, o: { guildId: string; seasonId: number | null; name: string; createdBy: string } & TournamentChannels): Tournament {
  const name = o.name.trim().replace(/\s+/g, " ").slice(0, NAME_MAX);
  if (name.length < 2) throw new TurnuvaError("Turnuva adı en az 2 karakter olmalı.");
  const id = Number(
    db
      .prepare("INSERT INTO tournaments (guild_id, season_id, name, apply_channel_id, fixture_channel_id, match_channel_id, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(o.guildId, o.seasonId, name, o.applyChannelId, o.fixtureChannelId, o.matchChannelId, o.createdBy).lastInsertRowid,
  );
  return findTournament(db, id)!;
}

export function findTournament(db: Database, id: number): Tournament | null {
  const r = db.prepare("SELECT * FROM tournaments WHERE id = ?").get(id) as TRow | undefined;
  return r ? toTournament(r) : null;
}

/** Yönetim listesi: bitmemiş turnuvalar + son bitenler (yeni önce). */
export function listTournaments(db: Database, guildId: string, limit = 20): Tournament[] {
  return (db.prepare("SELECT * FROM tournaments WHERE guild_id = ? AND status <> 'cancelled' ORDER BY (status = 'finished'), id DESC LIMIT ?").all(guildId, limit) as unknown as TRow[]).map(toTournament);
}

export function updateTournamentSetup(db: Database, id: number, name: string, ch: TournamentChannels): void {
  const clean = name.trim().replace(/\s+/g, " ").slice(0, NAME_MAX);
  if (clean.length < 2) throw new TurnuvaError("Turnuva adı en az 2 karakter olmalı.");
  db.prepare("UPDATE tournaments SET name = ?, apply_channel_id = ?, fixture_channel_id = ?, match_channel_id = ? WHERE id = ?").run(clean, ch.applyChannelId, ch.fixtureChannelId, ch.matchChannelId, id);
}

export function setApplyMessage(db: Database, id: number, messageId: string | null): void {
  db.prepare("UPDATE tournaments SET apply_message_id = ? WHERE id = ?").run(messageId, id);
}

export function setBracketMessage(db: Database, id: number, messageId: string | null): void {
  db.prepare("UPDATE tournaments SET bracket_message_id = ? WHERE id = ?").run(messageId, id);
}

/** Başvuru aç/kapa (yalnızca open ↔ closed). Değiştiyse true. */
export function setRegistrationOpen(db: Database, id: number, open: boolean): boolean {
  const [from, to] = open ? ["closed", "open"] : ["open", "closed"];
  return db.prepare("UPDATE tournaments SET status = ? WHERE id = ? AND status = ?").run(to, id, from).changes > 0;
}

/** Kura öncesi iptal. */
export function cancelTournament(db: Database, id: number): boolean {
  return db.prepare("UPDATE tournaments SET status = 'cancelled' WHERE id = ? AND status IN ('open', 'closed')").run(id).changes > 0;
}

// ---------------------------------------------------------------- Başvurular

export function entryCount(db: Database, tournamentId: number): number {
  return (db.prepare("SELECT COUNT(*) AS n FROM tournament_entries WHERE tournament_id = ?").get(tournamentId) as { n: number }).n;
}

export function hasEntry(db: Database, tournamentId: number, playerId: number): boolean {
  return db.prepare("SELECT 1 FROM tournament_entries WHERE tournament_id = ? AND player_id = ?").get(tournamentId, playerId) !== undefined;
}

export function listEntries(db: Database, tournamentId: number): Array<{ playerId: number; createdAt: string }> {
  return (db.prepare("SELECT player_id, created_at FROM tournament_entries WHERE tournament_id = ? ORDER BY created_at, player_id").all(tournamentId) as Array<{ player_id: number; created_at: string }>).map((r) => ({ playerId: r.player_id, createdAt: r.created_at }));
}

/** Başvuru ekler. Hata: başvurular kapalı, zaten başvurmuş, turnuva dolu. */
export function addEntry(db: Database, tournamentId: number, playerId: number): void {
  db.exec("BEGIN IMMEDIATE");
  try {
    const t = findTournament(db, tournamentId);
    if (!t || t.status !== "open") throw new TurnuvaError("Bu turnuvanın başvuruları kapalı.");
    if (hasEntry(db, tournamentId, playerId)) throw new TurnuvaError("Bu turnuvaya zaten başvurdun.");
    if (entryCount(db, tournamentId) >= PLAYERS_MAX) throw new TurnuvaError(`Turnuva dolu (en fazla ${PLAYERS_MAX} oyuncu).`);
    db.prepare("INSERT INTO tournament_entries (tournament_id, player_id) VALUES (?, ?)").run(tournamentId, playerId);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

/** Başvuruyu geri çeker (yalnızca başvurular açıkken). */
export function removeEntry(db: Database, tournamentId: number, playerId: number): boolean {
  const t = findTournament(db, tournamentId);
  if (!t || t.status !== "open") throw new TurnuvaError("Başvurular kapandı; artık geri çekilemez. Bir yetkiliye yaz.");
  return db.prepare("DELETE FROM tournament_entries WHERE tournament_id = ? AND player_id = ?").run(tournamentId, playerId).changes > 0;
}

/**
 * Başvurulardaki oyuncuyu oyun ID'si (# isteğe bağlı) ya da oyun içi isimle bulur (büyük/küçük harf fark etmez).
 * Yetkili "Oyuncu Değiştir" için: sunucudan çıkmış oyuncu kişi seçicide görünmediğinden yazıyla aranır.
 */
export function findEntryByIdentity(db: Database, tournamentId: number, query: string): { playerId: number; gameName: string; gameId: string }[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const id = q.startsWith("#") ? q : `#${q}`;
  const rows = db
    .prepare("SELECT p.id, p.game_name, p.game_id FROM tournament_entries e JOIN players p ON p.id = e.player_id WHERE e.tournament_id = ?")
    .all(tournamentId) as Array<{ id: number; game_name: string; game_id: string }>;
  const byId = rows.filter((r) => r.game_id.toLowerCase() === id);
  const hits = byId.length > 0 ? byId : rows.filter((r) => r.game_name.toLowerCase() === q);
  return hits.map((r) => ({ playerId: r.id, gameName: r.game_name, gameId: r.game_id }));
}

/** Kura çekilmeden (başvurular açık ya da kapalı) yetkili bir oyuncuyu başkasıyla değiştirir; oyuncu sayısı aynı kalır. */
export function replaceEntry(db: Database, tournamentId: number, outPlayerId: number, inPlayerId: number): void {
  db.exec("BEGIN IMMEDIATE");
  try {
    const t = findTournament(db, tournamentId);
    if (!t || (t.status !== "open" && t.status !== "closed")) throw new TurnuvaError("Kura çekilmiş turnuvada oyuncu değiştirilemez. Önce **Kurayı Sıfırla**.");
    if (!hasEntry(db, tournamentId, outPlayerId)) throw new TurnuvaError("Çıkacak oyuncu bu turnuvanın başvurularında yok.");
    if (hasEntry(db, tournamentId, inPlayerId)) throw new TurnuvaError("Girecek oyuncu zaten bu turnuvada.");
    db.prepare("DELETE FROM tournament_entries WHERE tournament_id = ? AND player_id = ?").run(tournamentId, outPlayerId);
    db.prepare("INSERT INTO tournament_entries (tournament_id, player_id) VALUES (?, ?)").run(tournamentId, inPlayerId);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

// ---------------------------------------------------------------- Maçlar

export type MatchStatus = "open" | "reported" | "done";

export interface TMatch {
  readonly id: number;
  readonly tournamentId: number;
  readonly round: number;
  readonly slot: number;
  readonly p1: number;
  /** null → bay */
  readonly p2: number | null;
  readonly status: MatchStatus;
  readonly p1Score: number | null;
  readonly p2Score: number | null;
  readonly winner: number | null;
  readonly forfeit: boolean;
  readonly reportedBy: number | null;
  readonly decidedBy: string | null;
  readonly decidedAt: string | null;
  readonly threadId: string | null;
}

interface MRow {
  id: number;
  tournament_id: number;
  round: number;
  slot: number;
  p1_player_id: number;
  p2_player_id: number | null;
  status: MatchStatus;
  p1_score: number | null;
  p2_score: number | null;
  winner_player_id: number | null;
  forfeit: number;
  reported_by_player_id: number | null;
  decided_by: string | null;
  decided_at: string | null;
  thread_id: string | null;
}

const toMatch = (r: MRow): TMatch => ({
  id: r.id,
  tournamentId: r.tournament_id,
  round: r.round,
  slot: r.slot,
  p1: r.p1_player_id,
  p2: r.p2_player_id,
  status: r.status,
  p1Score: r.p1_score,
  p2Score: r.p2_score,
  winner: r.winner_player_id,
  forfeit: r.forfeit === 1,
  reportedBy: r.reported_by_player_id,
  decidedBy: r.decided_by,
  decidedAt: r.decided_at,
  threadId: r.thread_id,
});

export const isBye = (m: TMatch) => m.p2 === null;
export const isSide = (m: TMatch, playerId: number) => m.p1 === playerId || m.p2 === playerId;

export function findTMatch(db: Database, id: number): TMatch | null {
  const r = db.prepare("SELECT * FROM tournament_matches WHERE id = ?").get(id) as MRow | undefined;
  return r ? toMatch(r) : null;
}

export function listTMatches(db: Database, tournamentId: number, round?: number): TMatch[] {
  const rows =
    round === undefined
      ? db.prepare("SELECT * FROM tournament_matches WHERE tournament_id = ? ORDER BY round, slot").all(tournamentId)
      : db.prepare("SELECT * FROM tournament_matches WHERE tournament_id = ? AND round = ? ORDER BY slot").all(tournamentId, round);
  return (rows as unknown as MRow[]).map(toMatch);
}

export function setMatchThread(db: Database, matchId: number, threadId: string | null): void {
  db.prepare("UPDATE tournament_matches SET thread_id = ? WHERE id = ?").run(threadId, matchId);
}

function insertSlots(db: Database, tournamentId: number, round: number, slots: readonly FirstRoundSlot[]): void {
  const ins = db.prepare("INSERT INTO tournament_matches (tournament_id, round, slot, p1_player_id, p2_player_id) VALUES (?, ?, ?, ?, ?)");
  const bye = db.prepare(`UPDATE tournament_matches SET status = 'done', winner_player_id = p1_player_id, decided_by = 'bay', decided_at = ${NOW} WHERE tournament_id = ? AND round = ? AND slot = ?`);
  for (const s of slots) {
    ins.run(tournamentId, round, s.slot, s.p1, s.p2);
    if (s.p2 === null) bye.run(tournamentId, round, s.slot);
  }
}

export interface ResetLeftovers {
  readonly threadIds: string[];
  readonly fixtureMessageIds: string[];
  readonly bracketMessageId: string | null;
}

/**
 * Kurayı sıfırlar (kullanıcı isteği 2026-10-11: kuradan sonra sunucuda olmayan oyuncu fark edildi): yalnızca 1. turda ve hiçbir
 * gerçek maç kesinleşmemişken. Maçlar ve tur mesaj kayıtları silinir, turnuva "başvurular kapalı" durumuna döner (başvurular
 * durur). Discord'da silinecek alt başlık / mesaj kimlikleri döner. Hata: TurnuvaError.
 */
export function resetDraw(db: Database, tournamentId: number): ResetLeftovers {
  db.exec("BEGIN IMMEDIATE");
  try {
    const t = findTournament(db, tournamentId);
    if (!t) throw new TurnuvaError("Turnuva bulunamadı.");
    if (t.status !== "running") throw new TurnuvaError("Yalnızca kurası çekilmiş, devam eden turnuvada kura sıfırlanır.");
    if (t.currentRound !== 1) throw new TurnuvaError("1. tur bitmiş; kura artık sıfırlanamaz.");
    const matches = listTMatches(db, tournamentId);
    if (matches.some((m) => !isBye(m) && m.status === "done")) throw new TurnuvaError("1. turda kesinleşmiş maç var; kura sıfırlanamaz. Sorunlu maçı yetkili **Hükmen** ile kapatabilir.");
    const left: ResetLeftovers = {
      threadIds: matches.map((m) => m.threadId).filter((x): x is string => x !== null),
      fixtureMessageIds: roundMessages(db, tournamentId, 1),
      bracketMessageId: t.bracketMessageId,
    };
    db.prepare("DELETE FROM tournament_matches WHERE tournament_id = ?").run(tournamentId);
    db.prepare("DELETE FROM tournament_rounds WHERE tournament_id = ?").run(tournamentId);
    db.prepare("UPDATE tournaments SET status = 'closed', total_rounds = 0, current_round = 0, started_at = NULL, bracket_message_id = NULL WHERE id = ?").run(tournamentId);
    db.exec("COMMIT");
    return left;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

/** Kura + başlat: başvurular kapalı olmalı, en az 2 oyuncu. 1. tur maçları (baylar kesin) yazılır. */
export function startTournament(db: Database, tournamentId: number, rng: Rng = Math.random): Tournament {
  db.exec("BEGIN IMMEDIATE");
  try {
    const t = findTournament(db, tournamentId);
    if (!t) throw new TurnuvaError("Turnuva bulunamadı.");
    if (t.status !== "closed") throw new TurnuvaError(t.status === "open" ? "Önce başvuruları kapat." : "Bu turnuvanın kurası zaten çekildi.");
    const players = listEntries(db, tournamentId).map((e) => e.playerId);
    if (players.length < PLAYERS_MIN) throw new TurnuvaError(`Kura için en az ${PLAYERS_MIN} başvuru gerekir (şu an ${players.length}).`);
    insertSlots(db, tournamentId, 1, drawFirstRound(players, rng));
    db.prepare(`UPDATE tournaments SET status = 'running', total_rounds = ?, current_round = 1, started_at = ${NOW} WHERE id = ?`).run(roundCount(players.length), tournamentId);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  return findTournament(db, tournamentId)!;
}

function requireEditable(db: Database, matchId: number): { t: Tournament; m: TMatch } {
  const m = findTMatch(db, matchId);
  if (!m) throw new TurnuvaError("Maç bulunamadı.");
  const t = findTournament(db, m.tournamentId)!;
  if (t.status !== "running" || m.round !== t.currentRound) throw new TurnuvaError("Bu maçın turu kapandı; sonuç artık değiştirilemez.");
  if (isBye(m)) throw new TurnuvaError("Bay geçilen maçta sonuç olmaz.");
  return { t, m };
}

/**
 * Oyuncunun skor bildirimi (kendi golü / rakibin golü). Bildirilmiş skor varsa üzerine yazılır (rakip itiraz ederek kendi skorunu
 * girebilir); onayı bildirenin rakibi ya da yetkili verir. Kesinleşmiş maçta bildirim yapılamaz.
 */
export function reportScore(db: Database, matchId: number, playerId: number, own: number, their: number): TMatch {
  const { m } = requireEditable(db, matchId);
  if (!isSide(m, playerId)) throw new TurnuvaError("Bu maçta oynamıyorsun.");
  if (m.status === "done") throw new TurnuvaError("Bu maçın sonucu kesinleşti.");
  if (own === their) throw new TurnuvaError("Maç berabere bitemez (altın gol).");
  const [s1, s2] = m.p1 === playerId ? [own, their] : [their, own];
  db.prepare(`UPDATE tournament_matches SET status = 'reported', p1_score = ?, p2_score = ?, reported_by_player_id = ?, reported_at = ${NOW} WHERE id = ? AND status <> 'done'`).run(s1, s2, playerId, matchId);
  return findTMatch(db, matchId)!;
}

export interface DecideResult {
  readonly match: TMatch;
  /** Bu kararla tur bitti: yeni turun numarası (yoksa null) */
  readonly newRound: number | null;
  /** Bu kararla turnuva bitti (final) */
  readonly finished: boolean;
}

/**
 * Sonucu kesinleştirir ve tur bittiyse sonraki turu açar / finali bitirir (tek işlem).
 *   kind "confirm": bildirilen skor onaylanır (by = onaylayan; çağıran rakip/yetkili olduğunu denetler)
 *   kind "score":   yetkili skoru yazar
 *   kind "forfeit": yetkili hükmen galibi seçer (skor yok)
 */
export function decideMatch(
  db: Database,
  matchId: number,
  by: string,
  d: { kind: "confirm" } | { kind: "score"; p1Score: number; p2Score: number } | { kind: "forfeit"; winner: number },
): DecideResult {
  db.exec("BEGIN IMMEDIATE");
  try {
    const { t, m } = requireEditable(db, matchId);
    if (d.kind === "confirm") {
      if (m.status !== "reported" || m.p1Score === null || m.p2Score === null) throw new TurnuvaError(m.status === "done" ? "Bu maçın sonucu zaten kesinleşti." : "Onaylanacak skor yok.");
      const winner = m.p1Score > m.p2Score ? m.p1 : m.p2!;
      db.prepare(`UPDATE tournament_matches SET status = 'done', winner_player_id = ?, forfeit = 0, decided_by = ?, decided_at = ${NOW} WHERE id = ?`).run(winner, by, matchId);
    } else if (d.kind === "score") {
      if (d.p1Score === d.p2Score) throw new TurnuvaError("Maç berabere bitemez (altın gol).");
      const winner = d.p1Score > d.p2Score ? m.p1 : m.p2!;
      db.prepare(`UPDATE tournament_matches SET status = 'done', p1_score = ?, p2_score = ?, winner_player_id = ?, forfeit = 0, decided_by = ?, decided_at = ${NOW} WHERE id = ?`).run(d.p1Score, d.p2Score, winner, by, matchId);
    } else {
      if (!isSide(m, d.winner)) throw new TurnuvaError("Hükmen galibi bu maçın oyuncusu olmalı.");
      db.prepare(`UPDATE tournament_matches SET status = 'done', p1_score = NULL, p2_score = NULL, winner_player_id = ?, forfeit = 1, decided_by = ?, decided_at = ${NOW} WHERE id = ?`).run(d.winner, by, matchId);
    }
    const out = advanceIfRoundDone(db, t);
    db.exec("COMMIT");
    return { match: findTMatch(db, matchId)!, ...out };
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

/** Turun bütün maçları kesinse: final ise turnuva biter, değilse sonraki tur yazılır. (işlem içinde çağrılır) */
function advanceIfRoundDone(db: Database, t: Tournament): { newRound: number | null; finished: boolean } {
  const round = listTMatches(db, t.id, t.currentRound);
  if (round.some((m) => m.status !== "done")) return { newRound: null, finished: false };
  if (t.currentRound >= t.totalRounds) {
    db.prepare(`UPDATE tournaments SET status = 'finished', champion_player_id = ?, finished_at = ${NOW} WHERE id = ?`).run(round[0]!.winner, t.id);
    return { newRound: null, finished: true };
  }
  const next = t.currentRound + 1;
  const hadBye = new Set(listTMatches(db, t.id).filter(isBye).map((m) => m.p1));
  insertSlots(db, t.id, next, nextRoundSlots(round.map((m) => m.winner!), hadBye));
  db.prepare("UPDATE tournaments SET current_round = ? WHERE id = ?").run(next, t.id);
  return { newRound: next, finished: false };
}

// ---------------------------------------------------------------- Yetkili sonuç düzeltme (kullanıcı isteği 2026-10-16)

export interface CorrectionTarget {
  readonly match: TMatch;
  /** Galibin girdiği sonraki tur maçı (sonuç bu turdaysa null). */
  readonly next: TMatch | null;
}

/**
 * Kesinleşmiş bir sonucun düzeltilebilir olup olmadığı. Düzeltilebilir: bu turun kesin maçı ya da bir önceki turun kesin maçı
 * (galibinin girdiği maç henüz oynanmamışsa). Bay maçı ve bitmiş turnuva düzeltilmez. Uygun değilse TurnuvaError.
 */
export function correctionTarget(db: Database, matchId: number): CorrectionTarget {
  const m = findTMatch(db, matchId);
  if (!m) throw new TurnuvaError("Maç bulunamadı.");
  const t = findTournament(db, m.tournamentId)!;
  if (t.status !== "running") throw new TurnuvaError(t.status === "finished" ? "Turnuva bitti; sonuç artık düzeltilemez." : "Turnuva sürmüyor.");
  if (isBye(m)) throw new TurnuvaError("Bay geçilen maçta sonuç olmaz.");
  if (m.status !== "done") throw new TurnuvaError("Bu maçın sonucu henüz kesinleşmedi; maçın alt başlığındaki yetkili butonlarını kullan.");
  if (m.round === t.currentRound) return { match: m, next: null };
  if (m.round !== t.currentRound - 1) throw new TurnuvaError("Yalnızca bu turun ya da bir önceki turun sonucu düzeltilebilir.");
  const next = listTMatches(db, t.id, t.currentRound).find((x) => x.p1 === m.winner || x.p2 === m.winner) ?? null;
  if (!next) throw new TurnuvaError("Galibin sonraki tur maçı bulunamadı.");
  if (!isBye(next) && next.status === "done") throw new TurnuvaError("Galibin sonraki tur maçı oynandı; bu sonuç artık düzeltilemez.");
  return { match: m, next };
}

export interface CorrectionResult {
  readonly match: TMatch;
  /** Galip değiştiyse güncellenen sonraki tur maçı; değişmediyse null. */
  readonly next: TMatch | null;
  /** Sonraki maçın silinmesi gereken eski alt başlığı (yeni oyuncuyla yeniden açılır). */
  readonly oldNextThreadId: string | null;
  readonly winnerChanged: boolean;
}

/**
 * Yetkili, kesinleşmiş sonucu düzeltir (yanlış galip seçildiyse). Galip değişirse sonraki tur maçında eski galibin yerine yeni galip
 * girer ve o maç (bildirilmiş skor dahil) sıfırlanır. Tek işlem.
 */
export function correctResult(db: Database, matchId: number, by: string, d: { kind: "score"; p1Score: number; p2Score: number } | { kind: "forfeit"; winner: number }): CorrectionResult {
  db.exec("BEGIN IMMEDIATE");
  try {
    const { match: m, next } = correctionTarget(db, matchId);
    let winner: number;
    if (d.kind === "score") {
      if (d.p1Score === d.p2Score) throw new TurnuvaError("Maç berabere bitemez (altın gol).");
      winner = d.p1Score > d.p2Score ? m.p1 : m.p2!;
      db.prepare(`UPDATE tournament_matches SET p1_score = ?, p2_score = ?, winner_player_id = ?, forfeit = 0, decided_by = ?, decided_at = ${NOW} WHERE id = ?`).run(d.p1Score, d.p2Score, winner, by, matchId);
    } else {
      if (!isSide(m, d.winner)) throw new TurnuvaError("Hükmen galibi bu maçın oyuncusu olmalı.");
      winner = d.winner;
      db.prepare(`UPDATE tournament_matches SET p1_score = NULL, p2_score = NULL, winner_player_id = ?, forfeit = 1, decided_by = ?, decided_at = ${NOW} WHERE id = ?`).run(winner, by, matchId);
    }
    const winnerChanged = winner !== m.winner;
    let oldNextThreadId: string | null = null;
    if (winnerChanged && next) {
      const col = next.p1 === m.winner ? "p1_player_id" : "p2_player_id";
      if (isBye(next)) {
        db.prepare(`UPDATE tournament_matches SET ${col} = ?, winner_player_id = ? WHERE id = ?`).run(winner, winner, next.id);
      } else {
        oldNextThreadId = next.threadId;
        db.prepare(`UPDATE tournament_matches SET ${col} = ?, status = 'open', p1_score = NULL, p2_score = NULL, reported_by_player_id = NULL, reported_at = NULL, thread_id = NULL WHERE id = ?`).run(winner, next.id);
      }
    }
    db.exec("COMMIT");
    return { match: findTMatch(db, matchId)!, next: winnerChanged && next ? findTMatch(db, next.id) : null, oldNextThreadId, winnerChanged };
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

/** Yetkili "Sonuç Düzelt" listesi: düzeltilebilir kesin maçlar (bu tur ve bir önceki tur). */
export function correctableMatches(db: Database, tournamentId: number): TMatch[] {
  const t = findTournament(db, tournamentId);
  if (!t || t.status !== "running") return [];
  const out: TMatch[] = [];
  for (const r of [t.currentRound, t.currentRound - 1]) {
    if (r < 1) continue;
    for (const m of listTMatches(db, t.id, r)) {
      if (isBye(m) || m.status !== "done") continue;
      try {
        correctionTarget(db, m.id);
        out.push(m);
      } catch {
        // düzeltilemez
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------- Tur fikstür mesajları

export function roundMessages(db: Database, tournamentId: number, round: number): string[] {
  const r = db.prepare("SELECT message_ids FROM tournament_rounds WHERE tournament_id = ? AND round = ?").get(tournamentId, round) as { message_ids: string } | undefined;
  if (!r) return [];
  try {
    const v = JSON.parse(r.message_ids) as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export function setRoundMessages(db: Database, tournamentId: number, round: number, ids: readonly string[]): void {
  db.prepare("INSERT INTO tournament_rounds (tournament_id, round, message_ids) VALUES (?, ?, ?) ON CONFLICT (tournament_id, round) DO UPDATE SET message_ids = excluded.message_ids").run(tournamentId, round, JSON.stringify(ids));
}

// ---------------------------------------------------------------- Profil

export interface TournamentRecordMatch {
  readonly round: number;
  readonly opponentId: number | null;
  readonly own: number | null;
  readonly their: number | null;
  /** null: henüz kesin değil */
  readonly won: boolean | null;
  readonly forfeit: boolean;
  readonly bye: boolean;
  readonly decidedAt: string | null;
}

export interface TournamentRecord {
  readonly tournament: Tournament;
  readonly matches: readonly TournamentRecordMatch[];
}

/** Oyuncunun girdiği turnuvalar (iptal edilenler hariç; yeni önce) ve her birindeki maçları (tur sırasıyla). */
export function tournamentRecordsOf(db: Database, playerId: number): TournamentRecord[] {
  const ts = (db
    .prepare("SELECT t.* FROM tournaments t JOIN tournament_entries e ON e.tournament_id = t.id WHERE e.player_id = ? AND t.status <> 'cancelled' ORDER BY t.id DESC")
    .all(playerId) as unknown as TRow[]).map(toTournament);
  return ts.map((t) => ({
    tournament: t,
    matches: (db.prepare("SELECT * FROM tournament_matches WHERE tournament_id = ? AND (p1_player_id = ? OR p2_player_id = ?) ORDER BY round").all(t.id, playerId, playerId) as unknown as MRow[]).map((r) => {
      const m = toMatch(r);
      const mine = m.p1 === playerId;
      return {
        round: m.round,
        opponentId: mine ? m.p2 : m.p1,
        own: mine ? m.p1Score : m.p2Score,
        their: mine ? m.p2Score : m.p1Score,
        won: m.status === "done" ? m.winner === playerId : null,
        forfeit: m.forfeit,
        bye: isBye(m),
        decidedAt: m.decidedAt,
      };
    }),
  }));
}
