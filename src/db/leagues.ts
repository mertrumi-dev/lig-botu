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
  readonly createdAt: string;
}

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
  created_at: string;
}

const COLUMNS =
  "id, guild_id, season_id, name, team_count, fixture_channel_id, standings_channel_id, status, created_by, started_at, next_post_at, last_posted_round, created_at";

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
    createdAt: row.created_at,
  };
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

export function listLeagues(db: Database, seasonId: number): League[] {
  const rows = db.prepare(`SELECT ${COLUMNS} FROM leagues WHERE season_id = ? ORDER BY id`).all(seasonId) as unknown as Row[];
  return rows.map(toLeague);
}

/** Ligdeki takımların başvuru ID'leri (eklenme sırasıyla). */
export function getLeagueTeamIds(db: Database, leagueId: number): number[] {
  const rows = db
    .prepare("SELECT team_application_id FROM league_teams WHERE league_id = ? ORDER BY rowid")
    .all(leagueId) as Array<{ team_application_id: number }>;
  return rows.map((r) => r.team_application_id);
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

/** Paylaşım sonrası: son paylaşılan hafta ve sıradaki zaman (null → paylaşım bitti). */
export function markPosted(db: Database, id: number, lastPostedRound: number, nextPostAt: Date | null): void {
  db.prepare(
    `UPDATE leagues SET last_posted_round = ?, next_post_at = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`,
  ).run(lastPostedRound, nextPostAt ? nextPostAt.toISOString() : null, id);
}
