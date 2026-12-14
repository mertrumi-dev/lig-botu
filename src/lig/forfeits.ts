import type { Database } from "../db/index.ts";
import { unreportedCount } from "../db/matches.ts";

export const FORFEIT_ALERT_PER_HALF = 3;
export const FORFEIT_ALERT_PER_SEASON = 4;

export type AlertKind = "half" | "season";

export function forfeitLosses(db: Database, leagueId: number, teamId: number, half: 1 | 2 | null): number {
  const sql = `SELECT COUNT(*) AS n FROM matches
               WHERE league_id = ? AND status = 'forfeit' AND home_score IS NOT NULL AND away_score IS NOT NULL
                 AND ((home_team_id = ? AND home_score < away_score) OR (away_team_id = ? AND away_score < home_score))${half === null ? "" : " AND half = ?"}`;
  const row = (half === null ? db.prepare(sql).get(leagueId, teamId, teamId) : db.prepare(sql).get(leagueId, teamId, teamId, half)) as { n: number };
  return row.n;
}

export interface Accumulation {
  readonly halfForfeits: number;
  readonly halfUnreported: number;
  readonly seasonForfeits: number;
  readonly seasonUnreported: number;
}

export function accumulation(db: Database, leagueId: number, teamId: number, half: 1 | 2): Accumulation {
  return {
    halfForfeits: forfeitLosses(db, leagueId, teamId, half),
    halfUnreported: unreportedCount(db, leagueId, teamId, half),
    seasonForfeits: forfeitLosses(db, leagueId, teamId, null),
    seasonUnreported: unreportedCount(db, leagueId, teamId, null),
  };
}

export function claimForfeitAlert(db: Database, leagueId: number, teamId: number, half: 1 | 2): AlertKind | null {
  const a = accumulation(db, leagueId, teamId, half);
  const candidates: AlertKind[] = [];
  if (a.seasonForfeits + a.seasonUnreported >= FORFEIT_ALERT_PER_SEASON) candidates.push("season");
  if (a.halfForfeits + a.halfUnreported >= FORFEIT_ALERT_PER_HALF) candidates.push("half");
  for (const kind of candidates) {
    const r = db
      .prepare("INSERT OR IGNORE INTO team_alerts (league_id, team_id, half, kind) VALUES (?, ?, ?, ?)")
      .run(leagueId, teamId, kind === "season" ? 0 : half, kind);
    if (r.changes === 1) return kind;
  }
  return null;
}

