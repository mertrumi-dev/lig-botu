// Ligler ve lig takımları. Tekillik kuralları veritabanı kısıtlarıyla garanti edilir:
//   - sezon içinde bitmemiş lig adı tekil (leagues_active_name)
//   - takım sezonda tek ligde (league_teams UNIQUE (season_id, team_application_id))

import type { Database } from "./index.ts";
import { INSERT_MATCH } from "./matches.ts";

export type LeagueStatus = "waiting" | "active" | "finished";

export interface League {
  readonly id: number;
  readonly guildId: string;
  readonly seasonId: number;
  readonly name: string;
  readonly teamCount: number;
  readonly fixtureChannelId: string;
  readonly standingsChannelId: string;
  readonly status: LeagueStatus;
  readonly createdBy: string;
  readonly startedAt: string | null;
  readonly nextPostAt: string | null;
  readonly lastPostedRound: number;
  /** Canlı puan durumu mesajı (puan kanalında sabit) */
  readonly liveStandingsMessageId: string | null;
  readonly liveKingsMessageId: string | null;
  readonly forfeitRightsChannelId: string | null;
  readonly postponeRightsChannelId: string | null;
  readonly liveForfeitRightsMessageId: string | null;
  readonly livePostponeRightsMessageId: string | null;
  /** Ligi Kapat ile kilitlendiği an */
  readonly finishedAt: string | null;
  readonly createdAt: string;
  /** Lige özel kanallar (lig kartı → Kanallar); zorunlular ayarlanmadan lig başlatılamaz, isteğe bağlılar boş kalabilir. */
  readonly resultReviewChannelId: string | null;
  readonly resultsChannelId: string | null;
  readonly scheduleChannelId: string | null;
  readonly dailyMatchesChannelId: string | null;
  readonly kingsChannelId: string | null;
  readonly potwChannelId: string | null;
  readonly totwChannelId: string | null;
  readonly announceChannelId: string | null;
  /** Transfer sistemi: transfer ve fesih kanalları; dönem açık mı; kanaldaki butonlu mesaj */
  readonly transferChannelId: string | null;
  readonly releaseChannelId: string | null;
  readonly transferOpen: boolean;
  readonly transferMessageId: string | null;
  /** Kupanın maç motoru olan lig satırıysa kupa ID'si (kupa/…); normal ligde null. Lig listelerinde görünmez. */
  readonly cupId: number | null;
}

export type LeagueChannelKey =
  | "fixtureChannelId" | "standingsChannelId"
  | "resultReviewChannelId" | "resultsChannelId" | "scheduleChannelId" | "dailyMatchesChannelId"
  | "kingsChannelId" | "potwChannelId" | "totwChannelId" | "announceChannelId" | "transferChannelId" | "releaseChannelId"
  | "forfeitRightsChannelId" | "postponeRightsChannelId";

const CHANNEL_COLUMN: Record<LeagueChannelKey, string> = {
  fixtureChannelId: "fixture_channel_id",
  standingsChannelId: "standings_channel_id",
  resultReviewChannelId: "result_review_channel_id",
  resultsChannelId: "results_channel_id",
  scheduleChannelId: "schedule_channel_id",
  dailyMatchesChannelId: "daily_matches_channel_id",
  kingsChannelId: "kings_channel_id",
  potwChannelId: "potw_channel_id",
  totwChannelId: "totw_channel_id",
  announceChannelId: "announce_channel_id",
  transferChannelId: "transfer_channel_id",
  releaseChannelId: "release_channel_id",
  forfeitRightsChannelId: "forfeit_rights_channel_id",
  postponeRightsChannelId: "postpone_rights_channel_id",
};

interface Row {
  id: number;
  guild_id: string;
  season_id: number;
  name: string;
  team_count: number;
  fixture_channel_id: string;
  standings_channel_id: string;
  status: LeagueStatus;
  created_by: string;
  started_at: string | null;
  next_post_at: string | null;
  last_posted_round: number;
  live_standings_message_id: string | null;
  live_kings_message_id: string | null;
  forfeit_rights_channel_id: string | null;
  postpone_rights_channel_id: string | null;
  live_forfeit_rights_message_id: string | null;
  live_postpone_rights_message_id: string | null;
  finished_at: string | null;
  created_at: string;
  result_review_channel_id: string | null;
  results_channel_id: string | null;
  schedule_channel_id: string | null;
  daily_matches_channel_id: string | null;
  kings_channel_id: string | null;
  potw_channel_id: string | null;
  totw_channel_id: string | null;
  announce_channel_id: string | null;
  transfer_channel_id: string | null;
  release_channel_id: string | null;
  transfer_open: number;
  transfer_message_id: string | null;
  cup_id: number | null;
}

const COLUMNS =
  "id, guild_id, season_id, name, team_count, fixture_channel_id, standings_channel_id, status, created_by, started_at, next_post_at, last_posted_round, live_standings_message_id, finished_at, created_at, " +
  "result_review_channel_id, results_channel_id, schedule_channel_id, daily_matches_channel_id, kings_channel_id, potw_channel_id, totw_channel_id, announce_channel_id, " +
  "transfer_channel_id, release_channel_id, transfer_open, transfer_message_id, live_kings_message_id, " +
  "forfeit_rights_channel_id, postpone_rights_channel_id, live_forfeit_rights_message_id, live_postpone_rights_message_id, cup_id";

function toLeague(row: Row): League {
  return {
    id: row.id,
    guildId: row.guild_id,
    seasonId: row.season_id,
    name: row.name,
    teamCount: row.team_count,
    fixtureChannelId: row.fixture_channel_id,
    standingsChannelId: row.standings_channel_id,
    status: row.status,
    createdBy: row.created_by,
    startedAt: row.started_at,
    nextPostAt: row.next_post_at,
    lastPostedRound: row.last_posted_round,
    liveStandingsMessageId: row.live_standings_message_id,
    liveKingsMessageId: row.live_kings_message_id,
    forfeitRightsChannelId: row.forfeit_rights_channel_id,
    postponeRightsChannelId: row.postpone_rights_channel_id,
    liveForfeitRightsMessageId: row.live_forfeit_rights_message_id,
    livePostponeRightsMessageId: row.live_postpone_rights_message_id,
    finishedAt: row.finished_at,
    createdAt: row.created_at,
    resultReviewChannelId: row.result_review_channel_id,
    resultsChannelId: row.results_channel_id,
    scheduleChannelId: row.schedule_channel_id,
    dailyMatchesChannelId: row.daily_matches_channel_id,
    kingsChannelId: row.kings_channel_id,
    potwChannelId: row.potw_channel_id,
    totwChannelId: row.totw_channel_id,
    announceChannelId: row.announce_channel_id,
    transferChannelId: row.transfer_channel_id,
    releaseChannelId: row.release_channel_id,
    transferOpen: row.transfer_open === 1,
    transferMessageId: row.transfer_message_id,
    cupId: row.cup_id,
  };
}

/** Transfer dönemini açar/kapatır (bitmemiş lig). Açarken kanal mesajı ID'si yazılır; kapatınca korunur (mesaj düzenlenir). */
export function setTransferWindow(db: Database, id: number, open: boolean, messageId: string | null = null): boolean {
  const r = db
    .prepare(
      `UPDATE leagues SET transfer_open = ?, transfer_message_id = COALESCE(?, transfer_message_id), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ? AND status != 'finished' AND transfer_open = ?`,
    )
    .run(open ? 1 : 0, messageId, id, open ? 0 : 1);
  return r.changes > 0;
}

/** Lige özel kanalları günceller (yalnızca verilen anahtarlar; bitmiş ligde değişmez). */
export function setLeagueChannels(db: Database, id: number, patch: Partial<Record<LeagueChannelKey, string>>): boolean {
  const keys = (Object.keys(patch) as LeagueChannelKey[]).filter((k) => patch[k] !== undefined);
  if (keys.length === 0) return false;
  const sets = keys.map((k) => `${CHANNEL_COLUMN[k]} = ?`).join(", ");
  const r = db
    .prepare(`UPDATE leagues SET ${sets}, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ? AND status != 'finished'`)
    .run(...keys.map((k) => patch[k]!), id);
  return r.changes > 0;
}

/** Sunucudaki bitmemiş ligler (bekleyen + aktif; kupa satırları hariç); kurulum kontrolü ve panel uyarıları için. */
export function listOpenLeagues(db: Database, guildId: string): League[] {
  const rows = db.prepare(`SELECT ${COLUMNS} FROM leagues WHERE guild_id = ? AND status != 'finished' AND cup_id IS NULL ORDER BY id`).all(guildId) as unknown as Row[];
  return rows.map(toLeague);
}

export class LeagueNameTakenError extends Error {
  override readonly name = "LeagueNameTakenError";
}

export class TeamAlreadyInLeagueError extends Error {
  override readonly name = "TeamAlreadyInLeagueError";
  readonly teamId: number;
  constructor(teamId: number) {
    super(`Takım zaten bir ligde: ${teamId}`);
    this.teamId = teamId;
  }
}

export function findLeagueById(db: Database, id: number): League | null {
  const row = db.prepare(`SELECT ${COLUMNS} FROM leagues WHERE id = ?`).get(id) as Row | undefined;
  return row ? toLeague(row) : null;
}

/** Sezonun ligleri (kupaların maç motoru satırları hariç). */
export function listLeagues(db: Database, seasonId: number): League[] {
  const rows = db.prepare(`SELECT ${COLUMNS} FROM leagues WHERE season_id = ? AND cup_id IS NULL ORDER BY id`).all(seasonId) as unknown as Row[];
  return rows.map(toLeague);
}

/** Ligde slot sahibi takımların başvuru ID'leri: aktif + kapalı (yerine takım gelmemiş). Devredilenler hariç. */
export function getLeagueTeamIds(db: Database, leagueId: number): number[] {
  const rows = db
    .prepare("SELECT team_application_id FROM league_teams WHERE league_id = ? AND status IN ('active', 'closed') ORDER BY rowid")
    .all(leagueId) as Array<{ team_application_id: number }>;
  return rows.map((r) => r.team_application_id);
}

export type SlotStatus = "active" | "closed" | "replaced";

export interface LeagueSlot {
  readonly teamId: number;
  readonly status: SlotStatus;
  readonly closedAt: string | null;
  readonly closedBy: string | null;
  readonly replacedBy: number | null;
  readonly replaces: number | null;
  readonly joinedRound: number | null;
}

export function listLeagueSlots(db: Database, leagueId: number): LeagueSlot[] {
  const rows = db
    .prepare(
      `SELECT team_application_id, status, closed_at, closed_by, replaced_by, replaces, joined_round
       FROM league_teams WHERE league_id = ? ORDER BY rowid`,
    )
    .all(leagueId) as Array<{
    team_application_id: number;
    status: SlotStatus;
    closed_at: string | null;
    closed_by: string | null;
    replaced_by: number | null;
    replaces: number | null;
    joined_round: number | null;
  }>;
  return rows.map((r) => ({
    teamId: r.team_application_id,
    status: r.status,
    closedAt: r.closed_at,
    closedBy: r.closed_by,
    replacedBy: r.replaced_by,
    replaces: r.replaces,
    joinedRound: r.joined_round,
  }));
}

/** Kapalı ama yerine takım gelmemiş slotların takım ID'leri. */
export function closedTeamIds(db: Database, leagueId: number): number[] {
  return listLeagueSlots(db, leagueId).filter((s) => s.status === "closed").map((s) => s.teamId);
}

/**
 * Devredilen takım → slotun güncel sahibi (zincir çözülür: A→B→C ise A→C, B→C).
 * Puan tablosunda geçmiş maçlar güncel sahibe yazılır (slot devri).
 */
export function slotAliases(db: Database, leagueId: number): Map<number, number> {
  const next = new Map<number, number>();
  for (const s of listLeagueSlots(db, leagueId)) if (s.status === "replaced" && s.replacedBy !== null) next.set(s.teamId, s.replacedBy);
  const resolved = new Map<number, number>();
  for (const from of next.keys()) {
    let cur = from;
    const seen = new Set<number>();
    while (next.has(cur) && !seen.has(cur)) {
      seen.add(cur);
      cur = next.get(cur)!;
    }
    resolved.set(from, cur);
  }
  return resolved;
}

const FORFEIT_DUE_SQL = `
  UPDATE matches SET status = 'forfeit',
    home_score = CASE WHEN home_team_id = ? THEN 0 ELSE ? END,
    away_score = CASE WHEN away_team_id = ? THEN 0 ELSE ? END
  WHERE league_id = ? AND status = 'scheduled' AND round <= ? AND (home_team_id = ? OR away_team_id = ?)`;

/**
 * Takımı kapatır (active → closed). Sırası gelmiş (round ≤ lastPostedRound) ve oynanmamış maçları hemen hükmen olur;
 * sonraki haftalar paylaşım sırasında (forfeitDueMatches). Kapalı olan ya da ligde olmayan takım için false.
 */
export function closeLeagueTeam(
  db: Database,
  leagueId: number,
  teamId: number,
  closedBy: string,
  lastPostedRound: number,
  forfeitScore: number,
): { ok: boolean; forfeited: number } {
  db.exec("BEGIN");
  try {
    const result = db
      .prepare(
        `UPDATE league_teams SET status = 'closed', closed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), closed_by = ?
         WHERE league_id = ? AND team_application_id = ? AND status = 'active'`,
      )
      .run(closedBy, leagueId, teamId);
    if (result.changes !== 1) {
      db.exec("ROLLBACK");
      return { ok: false, forfeited: 0 };
    }
    const forfeited = Number(
      db.prepare(FORFEIT_DUE_SQL).run(teamId, forfeitScore, teamId, forfeitScore, leagueId, lastPostedRound, teamId, teamId).changes,
    );
    db.exec("COMMIT");
    return { ok: true, forfeited };
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

/**
 * Bir haftanın sırası geldiğinde kapalı (yerine takım gelmemiş) takımların o haftadaki maçlarını hükmen yapar.
 * İki taraf da kapalıysa maç hükmen ama skorsuz kalır (puan tablosunda sayılmaz). Değişen maç sayısını döner.
 */
export function forfeitDueMatches(db: Database, leagueId: number, round: number, forfeitScore: number): number {
  const closed = closedTeamIds(db, leagueId);
  if (closed.length === 0) return 0;
  const closedSet = new Set(closed);
  let changed = 0;
  const update = db.prepare("UPDATE matches SET status = 'forfeit', home_score = ?, away_score = ? WHERE id = ? AND status = 'scheduled'");
  const rows = db
    .prepare("SELECT id, home_team_id, away_team_id FROM matches WHERE league_id = ? AND round = ? AND status = 'scheduled'")
    .all(leagueId, round) as Array<{ id: number; home_team_id: number; away_team_id: number }>;
  for (const m of rows) {
    const homeClosed = closedSet.has(m.home_team_id);
    const awayClosed = closedSet.has(m.away_team_id);
    if (!homeClosed && !awayClosed) continue;
    const home = homeClosed && awayClosed ? null : homeClosed ? 0 : forfeitScore;
    const away = homeClosed && awayClosed ? null : awayClosed ? 0 : forfeitScore;
    changed += Number(update.run(home, away, m.id).changes);
  }
  return changed;
}

export class SlotReplaceError extends Error {
  override readonly name = "SlotReplaceError";
}

/**
 * Kapalı slota yeni takım geçirir: kapalı satır 'replaced', yeni satır 'active' (replaces = eski takım),
 * sırası gelmemiş (round > lastPostedRound) ve oynanmamış maçlarda eski takımın yerini yeni takım alır.
 * Geçmiş sonuçlar ve hükmenler slota bağlı kalır (puan tablosu slotAliases ile birleştirir).
 */
export function replaceLeagueTeam(
  db: Database,
  leagueId: number,
  closedTeamId: number,
  newTeamId: number,
  by: string,
  lastPostedRound: number,
): { transferred: number } {
  const league = findLeagueById(db, leagueId);
  if (!league) throw new SlotReplaceError("Lig bulunamadı.");
  db.exec("BEGIN");
  try {
    const closed = db
      .prepare("UPDATE league_teams SET status = 'replaced', replaced_by = ? WHERE league_id = ? AND team_application_id = ? AND status = 'closed'")
      .run(newTeamId, leagueId, closedTeamId);
    if (closed.changes !== 1) throw new SlotReplaceError("Bu takım kapalı değil ya da yerine zaten takım geçmiş.");
    db.prepare(
      `INSERT INTO league_teams (league_id, season_id, team_application_id, status, replaces, joined_round)
       VALUES (?, ?, ?, 'active', ?, ?)`,
    ).run(leagueId, league.seasonId, newTeamId, closedTeamId, lastPostedRound + 1);
    const home = db
      .prepare("UPDATE matches SET home_team_id = ? WHERE league_id = ? AND home_team_id = ? AND status = 'scheduled' AND round > ?")
      .run(newTeamId, leagueId, closedTeamId, lastPostedRound).changes;
    const away = db
      .prepare("UPDATE matches SET away_team_id = ? WHERE league_id = ? AND away_team_id = ? AND status = 'scheduled' AND round > ?")
      .run(newTeamId, leagueId, closedTeamId, lastPostedRound).changes;
    db.exec("COMMIT");
    return { transferred: Number(home) + Number(away) };
  } catch (err) {
    db.exec("ROLLBACK");
    if (err instanceof SlotReplaceError) throw err;
    const message = (err as Error).message;
    if (message.includes("UNIQUE constraint failed") && message.includes("league_teams")) {
      throw new SlotReplaceError("Yeni takım bu sezon zaten bir ligde.");
    }
    throw err;
  }
}

/** Sezonda herhangi bir ligde olan takımlar → lig ID'si. */
export function teamsInLeagues(db: Database, seasonId: number): Map<number, number> {
  const rows = db
    .prepare("SELECT team_application_id, league_id FROM league_teams WHERE season_id = ?")
    .all(seasonId) as Array<{ team_application_id: number; league_id: number }>;
  return new Map(rows.map((r) => [r.team_application_id, r.league_id]));
}

export interface LeagueInput {
  readonly name: string;
  readonly nameKey: string;
  readonly teamCount: number;
  readonly fixtureChannelId: string;
  readonly standingsChannelId: string;
  readonly teamIds: readonly number[];
}

function mapConstraintError(err: unknown, teamIds: readonly number[], db: Database, seasonId: number, ownLeagueId: number | null): Error {
  const message = (err as Error).message;
  if (message.includes("UNIQUE constraint failed")) {
    if (message.includes("leagues.name_key")) return new LeagueNameTakenError("Lig adı bu sezonda kullanılıyor.");
    if (message.includes("league_teams.season_id") || message.includes("league_teams.team_application_id")) {
      const taken = teamsInLeagues(db, seasonId);
      for (const id of teamIds) {
        const leagueId = taken.get(id);
        if (leagueId !== undefined && leagueId !== ownLeagueId) return new TeamAlreadyInLeagueError(id);
      }
      return new TeamAlreadyInLeagueError(-1);
    }
  }
  return err as Error;
}

const INSERT_TEAM = "INSERT INTO league_teams (league_id, season_id, team_application_id) VALUES (?, ?, ?)";

export function createLeague(
  db: Database,
  input: LeagueInput & { readonly guildId: string; readonly seasonId: number; readonly createdBy: string },
): League {
  db.exec("BEGIN");
  try {
    const result = db
      .prepare(
        `INSERT INTO leagues (guild_id, season_id, name, name_key, team_count, fixture_channel_id, standings_channel_id, status, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'waiting', ?)`,
      )
      .run(input.guildId, input.seasonId, input.name, input.nameKey, input.teamCount, input.fixtureChannelId, input.standingsChannelId, input.createdBy);
    const id = Number(result.lastInsertRowid);
    const insertTeam = db.prepare(INSERT_TEAM);
    for (const teamId of input.teamIds) insertTeam.run(id, input.seasonId, teamId);
    db.exec("COMMIT");
    return findLeagueById(db, id)!;
  } catch (err) {
    db.exec("ROLLBACK");
    throw mapConstraintError(err, input.teamIds, db, input.seasonId, null);
  }
}

/** Yalnızca 'waiting' lig güncellenir; takım listesi tamamen değiştirilir. */
export function updateLeague(db: Database, id: number, input: LeagueInput): boolean {
  const league = findLeagueById(db, id);
  if (!league || league.status !== "waiting") return false;

  db.exec("BEGIN");
  try {
    db.prepare(
      `UPDATE leagues SET name = ?, name_key = ?, team_count = ?, fixture_channel_id = ?, standings_channel_id = ?,
         updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ? AND status = 'waiting'`,
    ).run(input.name, input.nameKey, input.teamCount, input.fixtureChannelId, input.standingsChannelId, id);
    db.prepare("DELETE FROM league_teams WHERE league_id = ?").run(id);
    const insertTeam = db.prepare(INSERT_TEAM);
    for (const teamId of input.teamIds) insertTeam.run(id, league.seasonId, teamId);
    db.exec("COMMIT");
    return true;
  } catch (err) {
    db.exec("ROLLBACK");
    throw mapConstraintError(err, input.teamIds, db, league.seasonId, id);
  }
}

/**
 * Ligi başlatır: 'waiting' → 'active', fikstür satırları yazılır, ilk haftalık paylaşım zamanı ayarlanır. Tek işlem.
 * İki kez tıklanırsa ikincisi false alır (durum artık 'waiting' değil).
 */
export function startLeague(
  db: Database,
  id: number,
  fixture: readonly { round: number; half: 1 | 2; home: number; away: number }[],
  nextPostAt: Date,
): boolean {
  db.exec("BEGIN");
  try {
    const result = db
      .prepare(
        `UPDATE leagues
         SET status = 'active', started_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), next_post_at = ?, last_posted_round = 0,
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ? AND status = 'waiting'`,
      )
      .run(nextPostAt.toISOString(), id);
    if (result.changes !== 1) {
      db.exec("ROLLBACK");
      return false;
    }
    const insert = db.prepare(INSERT_MATCH);
    for (const m of fixture) insert.run(id, m.round, m.half, m.home, m.away);
    db.exec("COMMIT");
    return true;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

/** Haftalık paylaşım sırası gelen aktif ligler. */
export function listLeaguesDueForPost(db: Database, now: Date): League[] {
  const rows = db
    .prepare(`SELECT ${COLUMNS} FROM leagues WHERE status = 'active' AND next_post_at IS NOT NULL AND next_post_at <= ? ORDER BY id`)
    .all(now.toISOString()) as unknown as Row[];
  return rows.map(toLeague);
}

/** Ligi kapat (kilit): yalnızca tüm haftalar atılmış (next_post_at NULL) aktif lig. */
export function finishLeague(db: Database, id: number): boolean {
  const r = db
    .prepare(`UPDATE leagues SET status = 'finished', finished_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
              WHERE id = ? AND status = 'active' AND next_post_at IS NULL`)
    .run(id);
  return r.changes === 1;
}

export function setLiveStandingsMessageId(db: Database, id: number, messageId: string): void {
  db.prepare("UPDATE leagues SET live_standings_message_id = ? WHERE id = ?").run(messageId, id);
}

export function setLiveKingsMessageId(db: Database, id: number, messageId: string): void {
  db.prepare("UPDATE leagues SET live_kings_message_id = ? WHERE id = ?").run(messageId, id);
}

export function setLiveRightsMessageId(db: Database, id: number, kind: "hukmen" | "ertele", messageId: string): void {
  const column = kind === "hukmen" ? "live_forfeit_rights_message_id" : "live_postpone_rights_message_id";
  db.prepare(`UPDATE leagues SET ${column} = ? WHERE id = ?`).run(messageId, id);
}

/**
 * Telafi günü (yetkili): sıradaki haftaya ertelenmiş maçlar bu haftaya geri alınır (play_round = son paylaşılan hafta) ve
 * sıradaki paylaşım bir gün ötelenir. Hafta numarası ilerlemez. Geri alınan maç ID'lerini döner; ertelenmiş maç yoksa boş.
 */
export function addMakeupDay(db: Database, leagueId: number, lastPostedRound: number): number[] {
  const rows = db
    .prepare("SELECT id FROM matches WHERE league_id = ? AND status = 'scheduled' AND play_round = ? AND round <= ? ORDER BY round, id")
    .all(leagueId, lastPostedRound + 1, lastPostedRound) as Array<{ id: number }>;
  if (rows.length === 0) return [];
  db.exec("BEGIN");
  try {
    const upd = db.prepare("UPDATE matches SET play_round = ? WHERE id = ?");
    for (const r of rows) upd.run(lastPostedRound, r.id);
    db.prepare(
      `UPDATE leagues SET next_post_at = strftime('%Y-%m-%dT%H:%M:%fZ', next_post_at, '+1 day'), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ? AND next_post_at IS NOT NULL`,
    ).run(leagueId);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  return rows.map((r) => r.id);
}

/** Yetkili: sıradaki paylaşımı hemen tetikle (döngü bir dakika içinde işler). */
export function postNow(db: Database, leagueId: number): boolean {
  const r = db.prepare("UPDATE leagues SET next_post_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ? AND status = 'active' AND next_post_at IS NOT NULL").run(leagueId);
  return r.changes === 1;
}

/** Paylaşım sonrası: son paylaşılan hafta ve sıradaki zaman (null → paylaşım bitti). */
export function markPosted(db: Database, id: number, lastPostedRound: number, nextPostAt: Date | null): void {
  db.prepare(
    `UPDATE leagues SET last_posted_round = ?, next_post_at = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`,
  ).run(lastPostedRound, nextPostAt ? nextPostAt.toISOString() : null, id);
}

/** Takımın bu sezon aktif slot sahibi olduğu, devam eden lig (yoksa null). */
/** Takımın bu sezon bulunduğu bitmemiş lig (bekleyen ya da aktif; slot durumu ne olursa olsun) — duyurular için. */
export function findLeagueForTeam(db: Database, seasonId: number, teamId: number): League | null {
  const row = db
    .prepare(
      `SELECT ${COLUMNS.split(", ").map((c) => `l.${c}`).join(", ")}
       FROM leagues l JOIN league_teams t ON t.league_id = l.id
       WHERE t.season_id = ? AND t.team_application_id = ? AND t.status != 'replaced' AND l.status != 'finished'`,
    )
    .get(seasonId, teamId) as Row | undefined;
  return row ? toLeague(row) : null;
}

export function findActiveLeagueForTeam(db: Database, seasonId: number, teamId: number): League | null {
  const row = db
    .prepare(
      `SELECT ${COLUMNS.split(", ").map((c) => `l.${c}`).join(", ")}
       FROM leagues l JOIN league_teams t ON t.league_id = l.id
       WHERE t.season_id = ? AND t.team_application_id = ? AND t.status = 'active' AND l.status = 'active'`,
    )
    .get(seasonId, teamId) as Row | undefined;
  return row ? toLeague(row) : null;
}

/**
 * Takımın bu sezon maç oynadığı devam eden yarışmalar: aktif slot sahibi olduğu aktif lig + aktif kupalar (kupa takımı).
 * Kaptan sonuç bildirimi ve saat ayarlama bunlara bakar (takım aynı anda lig ve kupada olabilir).
 */
export function activeCompetitionsForTeam(db: Database, seasonId: number, teamId: number): League[] {
  const cols = COLUMNS.split(", ").map((c) => `l.${c}`).join(", ");
  const rows = db
    .prepare(
      `SELECT ${cols} FROM leagues l JOIN league_teams t ON t.league_id = l.id
       WHERE t.season_id = ? AND t.team_application_id = ? AND t.status = 'active' AND l.status = 'active'
       UNION
       SELECT ${cols} FROM leagues l JOIN cup_teams c ON c.cup_id = l.cup_id
       WHERE c.season_id = ? AND c.team_id = ? AND l.status = 'active'
       ORDER BY 1`,
    )
    .all(seasonId, teamId, seasonId, teamId) as unknown as Row[];
  return rows.map(toLeague);
}
