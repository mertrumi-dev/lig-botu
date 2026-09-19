// İstatistik toplamları: yalnızca ONAYLANMIŞ maç bildirimlerindeki gol / asist / CS satırları sayılır (puan tablosuyla aynı mantık).
// Sezon toplamı (lig geneli) ve hafta toplamı (oynanan hafta = bildirimdeki round) ayrı sorgulanır.

import type { Database } from "../db/index.ts";
import type { Position } from "../kayit/positions.ts";

export interface PlayerTotals {
  readonly playerId: number;
  readonly gameName: string;
  readonly position: Position | null;
  /** Kayıttaki profil resmi (DATA_DIR'e göre yol) */
  readonly avatarPath: string;
  /** Oyuncunun en son istatistik girilen takımı */
  readonly teamId: number;
  readonly teamName: string;
  readonly goals: number;
  readonly assists: number;
  readonly cleanSheets: number;
}

interface SumRow {
  player_id: number;
  game_name: string;
  position: Position | null;
  avatar_path: string;
  goals: number;
  assists: number;
  clean_sheets: number;
}

interface TeamRow {
  player_id: number;
  team_id: number;
  team_name: string | null;
}

function totals(db: Database, leagueId: number, playRound: number | null): PlayerTotals[] {
  const roundFilter = playRound === null ? "" : " AND r.round = ?";
  const args = playRound === null ? [leagueId] : [leagueId, playRound];
  const sums = db
    .prepare(
      `SELECT s.player_id, p.game_name, p.position, p.avatar_path,
              SUM(s.goals) AS goals, SUM(s.assists) AS assists, SUM(s.clean_sheets) AS clean_sheets
       FROM match_stats s
       JOIN match_reports r ON r.id = s.report_id
       JOIN players p ON p.id = s.player_id
       WHERE r.status = 'approved' AND r.league_id = ?${roundFilter}
       GROUP BY s.player_id
       ORDER BY goals DESC, assists DESC, clean_sheets DESC, p.game_name`,
    )
    .all(...args) as unknown as SumRow[];
  // Oyuncunun takımı: en son istatistik satırındaki takım (sıralı okunur, sonuncu kalır).
  const teams = new Map<number, { id: number; name: string }>();
  const teamRows = db
    .prepare(
      `SELECT s.player_id, s.team_id, a.name AS team_name
       FROM match_stats s
       JOIN match_reports r ON r.id = s.report_id
       LEFT JOIN team_applications a ON a.id = s.team_id
       WHERE r.status = 'approved' AND r.league_id = ?${roundFilter}
       ORDER BY r.round, r.id`,
    )
    .all(...args) as unknown as TeamRow[];
  for (const t of teamRows) teams.set(t.player_id, { id: t.team_id, name: t.team_name ?? `#${t.team_id}` });
  return sums.map((r) => ({
    playerId: r.player_id,
    gameName: r.game_name,
    position: r.position,
    avatarPath: r.avatar_path,
    teamId: teams.get(r.player_id)?.id ?? 0,
    teamName: teams.get(r.player_id)?.name ?? "?",
    goals: r.goals,
    assists: r.assists,
    cleanSheets: r.clean_sheets,
  }));
}

/** Ligin sezon toplamları (oyuncu başına). */
export function leagueTotals(db: Database, leagueId: number): PlayerTotals[] {
  return totals(db, leagueId, null);
}

/** Bir haftada (oynanan hafta) toplanan istatistikler (oyuncu başına). */
export function roundTotals(db: Database, leagueId: number, playRound: number): PlayerTotals[] {
  return totals(db, leagueId, playRound);
}
