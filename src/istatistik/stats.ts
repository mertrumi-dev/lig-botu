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
  /** Yalnızca haftalık kaleci adaylarında: o hafta yenilen gol ve gol farkı (haftanın takımı kalecisi için). */
  readonly conceded?: number;
  readonly margin?: number;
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

/**
 * Bir haftada (oynanan hafta) toplanan istatistikler (oyuncu başına). Kaleciler (mevki GK) ayrıca yenilen gol / gol farkıyla gelir,
 * istatistiği olmasa bile (kullanıcı kararı 2026-09-27: CS alan kaleci yoksa haftanın takımına en az gol yiyen, eşitse en farklı
 * kazanan kaleci girer). Maçta hangi kalecinin oynadığı bilinmediğinden: o maçta istatistik satırı olan GK; yoksa takımın kadrosunda
 * tek GK varsa o; birden çok GK varsa ve hiçbirinin satırı yoksa o takımdan aday yok.
 */
export function roundTotals(db: Database, leagueId: number, playRound: number): PlayerTotals[] {
  const base = totals(db, leagueId, playRound);
  const keepers = weekKeepers(db, leagueId, playRound);
  const out = base.map((t) => {
    const k = keepers.get(t.playerId);
    return k ? { ...t, conceded: k.conceded, margin: k.margin } : t;
  });
  const seen = new Set(base.map((t) => t.playerId));
  for (const [playerId, k] of keepers) {
    if (seen.has(playerId)) continue;
    out.push({ playerId, gameName: k.gameName, position: "gk", avatarPath: k.avatarPath, teamId: k.teamId, teamName: k.teamName, goals: 0, assists: 0, cleanSheets: 0, conceded: k.conceded, margin: k.margin });
  }
  return out;
}

interface KeeperWeek {
  gameName: string;
  avatarPath: string;
  teamId: number;
  teamName: string;
  conceded: number;
  margin: number;
}

function weekKeepers(db: Database, leagueId: number, playRound: number): Map<number, KeeperWeek> {
  const reports = db
    .prepare("SELECT id, home_team_id, away_team_id, home_score, away_score FROM match_reports WHERE status = 'approved' AND league_id = ? AND round = ? ORDER BY id")
    .all(leagueId, playRound) as Array<{ id: number; home_team_id: number; away_team_id: number; home_score: number; away_score: number }>;
  const statGks = db.prepare(
    `SELECT DISTINCT s.player_id FROM match_stats s JOIN players p ON p.id = s.player_id WHERE s.report_id = ? AND s.team_id = ? AND p.position = 'gk'`,
  );
  const rosterGks = db.prepare(
    `SELECT m.player_id FROM team_members m JOIN players p ON p.id = m.player_id WHERE m.team_application_id = ? AND p.position = 'gk'`,
  );
  const player = db.prepare("SELECT game_name, avatar_path FROM players WHERE id = ?");
  const teamName = db.prepare("SELECT name FROM team_applications WHERE id = ?");
  const out = new Map<number, KeeperWeek>();
  for (const r of reports) {
    for (const [teamId, gf, ga] of [[r.home_team_id, r.home_score, r.away_score], [r.away_team_id, r.away_score, r.home_score]] as const) {
      let ids = (statGks.all(r.id, teamId) as Array<{ player_id: number }>).map((x) => x.player_id);
      if (ids.length === 0) {
        const roster = (rosterGks.all(teamId) as Array<{ player_id: number }>).map((x) => x.player_id);
        ids = roster.length === 1 ? roster : [];
      }
      for (const id of ids) {
        const prev = out.get(id);
        if (prev) {
          prev.conceded += ga;
          prev.margin += gf - ga;
          continue;
        }
        const p = player.get(id) as { game_name: string; avatar_path: string } | undefined;
        if (!p) continue;
        const t = teamName.get(teamId) as { name: string } | undefined;
        out.set(id, { gameName: p.game_name, avatarPath: p.avatar_path, teamId, teamName: t?.name ?? `#${teamId}`, conceded: ga, margin: gf - ga });
      }
    }
  }
  return out;
}
