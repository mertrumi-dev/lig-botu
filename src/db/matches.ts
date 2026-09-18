// Maçlar (fikstür satırları). Üretim leagues.startLeague içinde tek işlemde yapılır; burada okuma ve satır tipi.

import type { Database } from "./index.ts";

export type MatchStatus = "scheduled" | "played" | "postponed" | "forfeit";

export interface Match {
  readonly id: number;
  readonly leagueId: number;
  readonly round: number;
  readonly half: 1 | 2;
  readonly homeTeamId: number;
  readonly awayTeamId: number;
  readonly homeScore: number | null;
  readonly awayScore: number | null;
  readonly status: MatchStatus;
}

interface Row {
  id: number;
  league_id: number;
  round: number;
  half: 1 | 2;
  home_team_id: number;
  away_team_id: number;
  home_score: number | null;
  away_score: number | null;
  status: MatchStatus;
}

export const INSERT_MATCH = "INSERT INTO matches (league_id, round, half, home_team_id, away_team_id) VALUES (?, ?, ?, ?, ?)";

function toMatch(row: Row): Match {
  return {
    id: row.id,
    leagueId: row.league_id,
    round: row.round,
    half: row.half,
    homeTeamId: row.home_team_id,
    awayTeamId: row.away_team_id,
    homeScore: row.home_score,
    awayScore: row.away_score,
    status: row.status,
  };
}

export function listMatches(db: Database, leagueId: number, round?: number): Match[] {
  const rows = (
    round === undefined
      ? db.prepare("SELECT * FROM matches WHERE league_id = ? ORDER BY round, id").all(leagueId)
      : db.prepare("SELECT * FROM matches WHERE league_id = ? AND round = ? ORDER BY id").all(leagueId, round)
  ) as unknown as Row[];
  return rows.map(toMatch);
}

export function maxRound(db: Database, leagueId: number): number {
  const row = db.prepare("SELECT COALESCE(MAX(round), 0) AS r FROM matches WHERE league_id = ?").get(leagueId) as { r: number };
  return row.r;
}
