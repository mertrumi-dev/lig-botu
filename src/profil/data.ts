// Oyuncu ve takım profilleri (Maçkolik düzeni, 2026-09-20): veritabanından görünüm modeli. Salt okunur; Discord'a dokunmaz.
// Oyuncu "Maç" sayısı: kadro listesi tutulmadığı için, oyuncu kadrodayken takımının oynadığı (played/forfeit) maçlar sayılır.
// Kadro aralığı = (takıma katılış: transfer onayı ya da takım onayı) → (ayrılış: fesih ya da hâlâ kadroda); maç tarihi = saat
// ayarlama süresi (deadline_at), yoksa sonuç bildirimi tarihi. Gol/asist/CS yalnızca ONAYLI bildirimlerden.
// Piyasa değeri (src/deger/value.ts): sezon bazında maç/sonuç/istatistik/ödül girdilerinden hesaplanır; profil ve kadroda gösterilir.

import type { Database } from "../db/index.ts";
import { findLeagueById, findLeagueForTeam, getLeagueTeamIds, slotAliases, type League } from "../db/leagues.ts";
import { findScheduling } from "../db/scheduling.ts";
import { listMatches, type Match } from "../db/matches.ts";
import { findById, type Player } from "../db/players.ts";
import { getSeasonById, type Season } from "../db/seasons.ts";
import { findActiveByPlayer, findApplicationById, getRoster, type MemberRole, type RosterEntry, type TeamApplication } from "../db/teams.ts";
import { playerOfWeek, teamOfWeek } from "../istatistik/rank.ts";
import { leagueTotals, roundTotals } from "../istatistik/stats.ts";
import { listArchives } from "../lig/archive.ts";
import { computeStandings, type StandingRow } from "../lig/standings.ts";
import { computeValue, type ValueInput } from "../deger/value.ts";
import { getRating, rankOf } from "../db/elo.ts";
import { ALL_MODES, type EloMode } from "../elo/rating.ts";
import { tournamentHistory, type TournamentHistoryLine } from "../turnuva/history.ts";

export type ResultLetter = "G" | "B" | "M";

// ---------------------------------------------------------------- Ortak

interface DecidedMatchRow {
  id: number; league_id: number; league_name: string; season_id: number; season_number: number;
  round: number; play_round: number; home_team_id: number; away_team_id: number; home_score: number | null; away_score: number | null;
  status: string; unreported: number; played_at: string | null;
}

/** Takımın sonuçlanmış (played/forfeit) maçları, oynanma tarihiyle. */
function decidedMatchesOfTeam(db: Database, teamId: number): DecidedMatchRow[] {
  return db
    .prepare(
      `SELECT m.id, m.league_id, l.name AS league_name, l.season_id, se.number AS season_number, m.round, COALESCE(m.play_round, m.round) AS play_round,
              m.home_team_id, m.away_team_id, m.home_score, m.away_score, m.status, m.unreported,
              COALESCE(s.deadline_at, r.created_at) AS played_at
       FROM matches m
       JOIN leagues l ON l.id = m.league_id
       JOIN seasons se ON se.id = l.season_id
       LEFT JOIN match_scheduling s ON s.match_id = m.id
       LEFT JOIN match_reports r ON r.match_id = m.id
       WHERE (m.home_team_id = ? OR m.away_team_id = ?) AND m.status IN ('played', 'forfeit')
       ORDER BY se.number, l.id, play_round, m.round, m.id`,
    )
    .all(teamId, teamId) as unknown as DecidedMatchRow[];
}

export function resultFor(teamId: number, m: { home_team_id: number; away_team_id: number; home_score: number | null; away_score: number | null; unreported: number }): ResultLetter | null {
  if (m.home_score === null || m.away_score === null || m.unreported === 1) return null;
  const mine = m.home_team_id === teamId ? m.home_score : m.away_score;
  const theirs = m.home_team_id === teamId ? m.away_score : m.home_score;
  return mine > theirs ? "G" : mine === theirs ? "B" : "M";
}

// ---------------------------------------------------------------- Oyuncu profili

export interface Membership {
  readonly teamId: number;
  readonly teamName: string;
  readonly seasonId: number;
  readonly seasonNumber: number;
  readonly role: MemberRole | null;
  /** ISO; katılış */
  readonly from: string;
  /** ISO; null → hâlâ kadroda */
  readonly to: string | null;
}

/** Oyuncunun takım geçmişi: güncel kadro satırları + fesihle biten dönemler. */
export function membershipsOf(db: Database, playerId: number): Membership[] {
  const joins = db.prepare("SELECT team_id, decided_at FROM transfers WHERE player_id = ? AND status = 'approved' ORDER BY decided_at").all(playerId) as Array<{ team_id: number; decided_at: string }>;
  const startFor = (teamId: number, approvedAt: string | null, createdAt: string, before: string | null): string => {
    const j = joins.filter((x) => x.team_id === teamId && (before === null || x.decided_at < before)).at(-1);
    return j?.decided_at ?? approvedAt ?? createdAt;
  };
  const current = db
    .prepare(
      `SELECT m.team_application_id AS team_id, a.name, m.season_id, se.number AS season_number, m.role, a.decided_at, a.created_at
       FROM team_members m JOIN team_applications a ON a.id = m.team_application_id JOIN seasons se ON se.id = m.season_id
       WHERE m.player_id = ? AND a.status != 'rejected'`,
    )
    .all(playerId) as Array<{ team_id: number; name: string; season_id: number; season_number: number; role: MemberRole; decided_at: string | null; created_at: string }>;
  const released = db
    .prepare(
      `SELECT r.team_id, a.name, r.season_id, se.number AS season_number, r.created_at AS released_at, a.decided_at, a.created_at
       FROM releases r JOIN team_applications a ON a.id = r.team_id JOIN seasons se ON se.id = r.season_id
       WHERE r.player_id = ? ORDER BY r.id`,
    )
    .all(playerId) as Array<{ team_id: number; name: string; season_id: number; season_number: number; released_at: string; decided_at: string | null; created_at: string }>;
  const out: Membership[] = [];
  for (const r of released) out.push({ teamId: r.team_id, teamName: r.name, seasonId: r.season_id, seasonNumber: r.season_number, role: "player", from: startFor(r.team_id, r.decided_at, r.created_at, r.released_at), to: r.released_at });
  for (const c of current) out.push({ teamId: c.team_id, teamName: c.name, seasonId: c.season_id, seasonNumber: c.season_number, role: c.role, from: startFor(c.team_id, c.decided_at, c.created_at, null), to: null });
  return out.sort((a, b) => a.seasonNumber - b.seasonNumber || a.from.localeCompare(b.from));
}

function inInterval(playedAt: string | null, m: Membership): boolean {
  if (playedAt === null) return m.to === null; // tarihsiz maç: yalnızca hâlâ kadrodaysa say
  return playedAt >= m.from && (m.to === null || playedAt <= m.to);
}

export interface PlayerMatchLine {
  /** null: lig/kupa maçı; doluysa 1v1 turnuva maçı ("1V1 Turnuvası · YF"; istatistik yok — kullanıcı kararı 2026-10-09) */
  readonly stage: string | null;
  readonly seasonNumber: number;
  readonly leagueName: string;
  readonly round: number;
  readonly playRound: number;
  readonly homeName: string;
  readonly awayName: string;
  readonly homeScore: number | null;
  readonly awayScore: number | null;
  readonly result: ResultLetter | null;
  readonly forfeit: boolean;
  readonly unreported: boolean;
  readonly goals: number;
  readonly assists: number;
  readonly cleanSheets: number;
}

export interface PlayerSeasonLine {
  readonly seasonNumber: number;
  readonly leagueName: string;
  readonly teamName: string;
  readonly matches: number;
  readonly goals: number;
  readonly assists: number;
  readonly cleanSheets: number;
}

export interface PlayerTransferLine {
  readonly at: string;
  readonly kind: "transfer" | "forced" | "release_captain" | "release_self" | "release_forced";
  readonly teamName: string;
}

export interface PlayerEloLine {
  readonly mode: EloMode;
  readonly rating: number;
  readonly matches: number;
  readonly wins: number;
  readonly losses: number;
  readonly best: number;
  readonly rank: number | null;
}

export interface PlayerProfile {
  readonly player: Player;
  readonly current: {
    readonly seasonNumber: number;
    readonly team: { readonly id: number; readonly name: string; readonly roleId: string | null; readonly role: MemberRole } | null;
    readonly leagueName: string | null;
    readonly matches: number;
    readonly won: number;
    readonly drawn: number;
    readonly lost: number;
    readonly goals: number;
    readonly assists: number;
    readonly cleanSheets: number;
    readonly potw: number;
    readonly totw: number;
  } | null;
  readonly career: { readonly matches: number; readonly goals: number; readonly assists: number; readonly cleanSheets: number };
  readonly seasons: PlayerSeasonLine[];
  readonly recentMatches: PlayerMatchLine[];
  readonly teams: Array<{ readonly seasonNumber: number; readonly teamName: string; readonly role: MemberRole | null; readonly current: boolean }>;
  readonly transfers: PlayerTransferLine[];
  readonly honours: {
    readonly champion: number; readonly goals: number; readonly assists: number; readonly cleanSheets: number; readonly potw: number; readonly totw: number;
    /** 1v1 turnuva dereceleri (bitmiş turnuvalar): şampiyon / finalist / yarı finalist */
    readonly tournamentChampion: number; readonly tournamentRunnerUp: number; readonly tournamentSemi: number;
  };
  /**
   * Rekabet: ilk satır (`rush`) ORTAK puan ve tüm ELO+Ranked maçlarının toplamı (puan tek; 2026-09-26). Diğer satırlar mod bazında
   * maç / G-M (kesin maçlardan); onlarda `rating` ortak puandır, `rank` yok.
   */
  readonly elo: PlayerEloLine[];
  /** Sezonluk piyasa değerleri (yeni sezon önce); `current` = güncel sezon (yoksa taban), `peak` = en yüksek */
  readonly values: { readonly current: number; readonly peak: number; readonly seasons: Array<{ readonly seasonNumber: number; readonly value: number; readonly input: ValueInput }> };
  /** 1v1 turnuvaları (2026-10-09): derece + maçlar, yeni önce */
  readonly tournaments: readonly TournamentHistoryLine[];
}

/** Bir ligin haftalık ödülleri: oyuncu → {maçın adamı, haftanın takımı} (onaylı haftalar; bir kez hesaplanır). */
export function leagueWeeklyHonours(db: Database, leagueId: number): Map<number, { potw: number; totw: number }> {
  const out = new Map<number, { potw: number; totw: number }>();
  const bump = (playerId: number, key: "potw" | "totw") => {
    const cur = out.get(playerId) ?? { potw: 0, totw: 0 };
    out.set(playerId, { ...cur, [key]: cur[key] + 1 });
  };
  const rounds = db.prepare("SELECT DISTINCT round FROM match_reports WHERE league_id = ? AND status = 'approved' ORDER BY round").all(leagueId) as Array<{ round: number }>;
  for (const { round } of rounds) {
    const week = roundTotals(db, leagueId, round);
    const mvp = playerOfWeek(week);
    if (mvp) bump(mvp.playerId, "potw");
    const team = teamOfWeek(week);
    for (const p of [...Object.values(team.starters), ...Object.values(team.subs)]) if (p) bump(p.playerId, "totw");
  }
  return out;
}

type HonourCache = Map<number, Map<number, { potw: number; totw: number }>>;
function honoursFor(db: Database, cache: HonourCache, leagueId: number, playerId: number): { potw: number; totw: number } {
  let m = cache.get(leagueId);
  if (!m) {
    m = leagueWeeklyHonours(db, leagueId);
    cache.set(leagueId, m);
  }
  return m.get(playerId) ?? { potw: 0, totw: 0 };
}

type MatchLine = PlayerMatchLine & { teamId: number; leagueId: number; matchId: number; playedAt: string | null };

/** Sezon bazında değer girdileri ve değerler (tüm ligler/takımlar toplanır). */
export function seasonValues(
  db: Database,
  player: Player,
  lines: readonly MatchLine[],
  memberships: readonly Membership[],
  cache: HonourCache,
): Array<{ seasonNumber: number; value: number; input: ValueInput }> {
  const archives = listArchives(db, player.guildId);
  const teamIdsBySeason = new Map<number, Set<number>>();
  for (const m of memberships) teamIdsBySeason.set(m.seasonNumber, new Set([...(teamIdsBySeason.get(m.seasonNumber) ?? []), m.teamId]));
  const isLeader = (rows: Array<{ name: string; value: number }>) => rows.length > 0 && rows.some((r) => r.name === player.gameName && r.value === rows[0]!.value);
  const seasonsSet = new Set<number>([...lines.map((l) => l.seasonNumber), ...memberships.map((m) => m.seasonNumber)]);
  const out: Array<{ seasonNumber: number; value: number; input: ValueInput }> = [];
  for (const seasonNumber of seasonsSet) {
    const mine = lines.filter((l) => l.seasonNumber === seasonNumber);
    let potw = 0;
    let totw = 0;
    for (const leagueId of new Set(mine.map((l) => l.leagueId))) {
      const h = honoursFor(db, cache, leagueId, player.id);
      potw += h.potw;
      totw += h.totw;
    }
    const seasonArchives = archives.filter((a) => a.seasonNumber === seasonNumber);
    const input: ValueInput = {
      position: player.position,
      matches: mine.length,
      won: mine.filter((l) => l.result === "G").length,
      drawn: mine.filter((l) => l.result === "B").length,
      goals: mine.reduce((s, l) => s + l.goals, 0),
      assists: mine.reduce((s, l) => s + l.assists, 0),
      cleanSheets: mine.reduce((s, l) => s + l.cleanSheets, 0),
      potw,
      totw,
      champion: seasonArchives.filter((a) => a.championTeamId !== null && (teamIdsBySeason.get(seasonNumber)?.has(a.championTeamId) ?? false)).length,
      leader: seasonArchives.reduce((s, a) => s + [a.leaders.goals, a.leaders.assists, a.leaders.cleanSheets].filter(isLeader).length, 0),
    };
    out.push({ seasonNumber, value: computeValue(input), input });
  }
  return out.sort((a, b) => b.seasonNumber - a.seasonNumber);
}

/** Oyuncunun onaylı istatistikleri: maç → {gol, asist, cs}. */
function statsByMatch(db: Database, playerId: number): Map<number, { goals: number; assists: number; cleanSheets: number; leagueId: number; teamId: number }> {
  const rows = db
    .prepare(
      `SELECT r.match_id, r.league_id, s.team_id, s.goals, s.assists, s.clean_sheets
       FROM match_stats s JOIN match_reports r ON r.id = s.report_id
       WHERE s.player_id = ? AND r.status = 'approved'`,
    )
    .all(playerId) as Array<{ match_id: number; league_id: number; team_id: number; goals: number; assists: number; clean_sheets: number }>;
  return new Map(rows.map((r) => [r.match_id, { goals: r.goals, assists: r.assists, cleanSheets: r.clean_sheets, leagueId: r.league_id, teamId: r.team_id }]));
}

/** Haftanın adamı / haftanın takımı sayıları (verilen liglerde; önbellekli). */
function weeklyHonours(db: Database, cache: HonourCache, playerId: number, leagueIds: readonly number[]): { potw: number; totw: number } {
  let potw = 0;
  let totw = 0;
  for (const leagueId of leagueIds) {
    const h = honoursFor(db, cache, leagueId, playerId);
    potw += h.potw;
    totw += h.totw;
  }
  return { potw, totw };
}

/** Oyuncunun kadrodayken oynanan maçları (+ istatistik girilmiş eski maçlar), tarihe göre sıralı. */
export function playerMatchLines(db: Database, playerId: number, memberships: readonly Membership[]): MatchLine[] {
  const stats = statsByMatch(db, playerId);
  const name = (id: number) => findApplicationById(db, id)?.name ?? `#${id}`;
  const lines: MatchLine[] = [];
  const seen = new Set<number>();
  for (const m of memberships) {
    for (const row of decidedMatchesOfTeam(db, m.teamId)) {
      if (seen.has(row.id) || !inInterval(row.played_at, m)) continue;
      seen.add(row.id);
      const st = stats.get(row.id);
      lines.push({
        stage: null, playedAt: row.played_at,
        seasonNumber: row.season_number, leagueName: row.league_name, round: row.round, playRound: row.play_round,
        homeName: name(row.home_team_id), awayName: name(row.away_team_id), homeScore: row.home_score, awayScore: row.away_score,
        result: resultFor(m.teamId, row), forfeit: row.status === "forfeit", unreported: row.unreported === 1,
        goals: st?.goals ?? 0, assists: st?.assists ?? 0, cleanSheets: st?.cleanSheets ?? 0, teamId: m.teamId, leagueId: row.league_id, matchId: row.id,
      });
    }
  }
  // İstatistik girilmiş ama kadro aralığına düşmeyen maçlar (eski veri): yine sayılır.
  for (const [matchId, st] of stats) {
    if (seen.has(matchId)) continue;
    const row = db
      .prepare(
        `SELECT m.id, m.league_id, l.name AS league_name, l.season_id, se.number AS season_number, m.round, COALESCE(m.play_round, m.round) AS play_round,
                m.home_team_id, m.away_team_id, m.home_score, m.away_score, m.status, m.unreported, NULL AS played_at
         FROM matches m JOIN leagues l ON l.id = m.league_id JOIN seasons se ON se.id = l.season_id WHERE m.id = ?`,
      )
      .get(matchId) as DecidedMatchRow | undefined;
    if (!row) continue;
    seen.add(matchId);
    lines.push({
      stage: null, playedAt: null,
      seasonNumber: row.season_number, leagueName: row.league_name, round: row.round, playRound: row.play_round,
      homeName: name(row.home_team_id), awayName: name(row.away_team_id), homeScore: row.home_score, awayScore: row.away_score,
      result: resultFor(st.teamId, row), forfeit: row.status === "forfeit", unreported: row.unreported === 1,
      goals: st.goals, assists: st.assists, cleanSheets: st.cleanSheets, teamId: st.teamId, leagueId: row.league_id, matchId,
    });
  }
  lines.sort((a, b) => a.seasonNumber - b.seasonNumber || a.playRound - b.playRound || a.round - b.round || a.matchId - b.matchId);
  return lines;
}

/** Tur adının kısası (Maçları tablosunun dar ilk sütunu için). */
function shortRound(label: string): string {
  if (label === "Final") return "F";
  if (label === "Yarı Final") return "YF";
  if (label === "Çeyrek Final") return "ÇF";
  return label.replace(/^Son /, "S").replace(/^(\d+)\. Tur$/, "T$1");
}

/**
 * "Maçları" tablosu (son 8): lig/kupa maçları + kesinleşmiş 1v1 turnuva maçları (bay hariç), eskiden yeniye sıralanıp sondan 8'i, yeni önce.
 * Turnuva maçı profil sahibi solda "Oyuncu 5 - 1 Rakip" diye yazılır; gol/asist/CS yok.
 */
function recentMatches(lines: readonly MatchLine[], tournaments: readonly TournamentHistoryLine[], playerName: string): PlayerMatchLine[] {
  const timed: Array<{ line: PlayerMatchLine; season: number; at: string }> = lines.map((l) => ({ line: l, season: l.seasonNumber, at: l.playedAt ?? "" }));
  for (const t of tournaments) {
    for (const r of t.rows) {
      if (r.result === null) continue;
      // 1v1'de ev sahibi yok: profil sahibi solda, rakip sağda ("Onbir 5 - 1 Gunes"; kullanıcı örneği 2026-10-09).
      const left = { name: playerName, score: r.own };
      const right = { name: r.opponent, score: r.their };
      const season = t.seasonNumber ?? 0;
      timed.push({
        season,
        at: r.decidedAt ?? "",
        line: {
          stage: `1V1 Turnuvası · ${shortRound(r.round)}`, seasonNumber: season, leagueName: t.name, round: 0, playRound: 0,
          homeName: left.name, awayName: right.name, homeScore: r.forfeit ? null : left.score, awayScore: r.forfeit ? null : right.score,
          result: r.result, forfeit: r.forfeit, unreported: false, goals: 0, assists: 0, cleanSheets: 0,
        },
      });
    }
  }
  // Kararlı sıralama: lig satırları zaten sıralı; sezon, sonra tarih (tarihsiz eski satırlar sezonun başında kalır).
  timed.sort((a, b) => a.season - b.season || a.at.localeCompare(b.at));
  return timed.slice(-8).reverse().map((x) => x.line);
}

export function loadPlayerProfile(db: Database, playerId: number, currentSeason: Season | null): PlayerProfile | null {
  const player = findById(db, playerId);
  if (!player) return null;
  const memberships = membershipsOf(db, playerId);
  const lines = playerMatchLines(db, playerId, memberships);
  const name = (id: number) => findApplicationById(db, id)?.name ?? `#${id}`;
  const cache: HonourCache = new Map();

  // Sezon bazında (sezon · lig · takım).
  const groups = new Map<string, PlayerSeasonLine>();
  for (const l of lines) {
    const key = `${l.seasonNumber}|${l.leagueName}|${l.teamId}`;
    const g = groups.get(key) ?? { seasonNumber: l.seasonNumber, leagueName: l.leagueName, teamName: name(l.teamId), matches: 0, goals: 0, assists: 0, cleanSheets: 0 };
    groups.set(key, { ...g, matches: g.matches + 1, goals: g.goals + l.goals, assists: g.assists + l.assists, cleanSheets: g.cleanSheets + l.cleanSheets });
  }
  const seasons = [...groups.values()].sort((a, b) => b.seasonNumber - a.seasonNumber || a.leagueName.localeCompare(b.leagueName));
  const career = seasons.reduce((c, s) => ({ matches: c.matches + s.matches, goals: c.goals + s.goals, assists: c.assists + s.assists, cleanSheets: c.cleanSheets + s.cleanSheets }), { matches: 0, goals: 0, assists: 0, cleanSheets: 0 });

  // Güncel sezon.
  let current: PlayerProfile["current"] = null;
  if (currentSeason) {
    const membership = findActiveByPlayer(db, currentSeason.id, playerId);
    const league = membership ? findLeagueForTeam(db, currentSeason.id, membership.application.id) : null;
    const mine = lines.filter((l) => l.seasonNumber === currentSeason.number);
    const leagueIds = [...new Set(mine.map((l) => l.leagueId))];
    const wk = weeklyHonours(db, cache, playerId, leagueIds);
    current = {
      seasonNumber: currentSeason.number,
      team: membership ? { id: membership.application.id, name: membership.application.name, roleId: membership.application.roleId, role: membership.role } : null,
      leagueName: league?.name ?? null,
      matches: mine.length,
      won: mine.filter((l) => l.result === "G").length,
      drawn: mine.filter((l) => l.result === "B").length,
      lost: mine.filter((l) => l.result === "M").length,
      goals: mine.reduce((s, l) => s + l.goals, 0),
      assists: mine.reduce((s, l) => s + l.assists, 0),
      cleanSheets: mine.reduce((s, l) => s + l.cleanSheets, 0),
      potw: wk.potw,
      totw: wk.totw,
    };
  }

  // Takım geçmişi (Maçkolik "Kariyer"): sezon → takım.
  const teams = memberships
    .map((m) => ({ seasonNumber: m.seasonNumber, teamName: m.teamName, role: m.role, current: m.to === null }))
    .sort((a, b) => b.seasonNumber - a.seasonNumber);

  // Transferler ve fesihler.
  const transfers: PlayerTransferLine[] = [
    ...(db.prepare("SELECT team_id, kind, decided_at FROM transfers WHERE player_id = ? AND status = 'approved'").all(playerId) as Array<{ team_id: number; kind: "transfer" | "forced"; decided_at: string }>).map((t) => ({ at: t.decided_at, kind: t.kind, teamName: name(t.team_id) })),
    ...(db.prepare("SELECT team_id, kind, created_at FROM releases WHERE player_id = ?").all(playerId) as Array<{ team_id: number; kind: "captain" | "self" | "forced"; created_at: string }>).map((r) => ({ at: r.created_at, kind: `release_${r.kind}` as PlayerTransferLine["kind"], teamName: name(r.team_id) })),
  ].sort((a, b) => b.at.localeCompare(a.at));

  const tournaments = tournamentHistory(db, playerId);

  // Ödüller: arşivlerden (şampiyonluk, krallıklar) + tüm liglerde haftalık ödüller + 1v1 turnuva dereceleri.
  const archives = listArchives(db, player.guildId);
  const teamIdsBySeason = new Map<number, Set<number>>();
  for (const m of memberships) teamIdsBySeason.set(m.seasonNumber, new Set([...(teamIdsBySeason.get(m.seasonNumber) ?? []), m.teamId]));
  const isLeader = (rows: Array<{ name: string; value: number }>) => rows.length > 0 && rows.some((r) => r.name === player.gameName && r.value === rows[0]!.value);
  const honours = {
    champion: archives.filter((a) => a.championTeamId !== null && (teamIdsBySeason.get(a.seasonNumber)?.has(a.championTeamId) ?? false)).length,
    goals: archives.filter((a) => isLeader(a.leaders.goals)).length,
    assists: archives.filter((a) => isLeader(a.leaders.assists)).length,
    cleanSheets: archives.filter((a) => isLeader(a.leaders.cleanSheets)).length,
    ...weeklyHonours(db, cache, playerId, [...new Set(lines.map((l) => l.leagueId))]),
    tournamentChampion: tournaments.filter((t) => t.placementKind === "champion").length,
    tournamentRunnerUp: tournaments.filter((t) => t.placementKind === "runnerUp").length,
    tournamentSemi: tournaments.filter((t) => t.placementKind === "semi").length,
  };

  // Piyasa değerleri (sezonluk).
  const valueSeasons = seasonValues(db, player, lines, memberships, cache);
  const currentValue = currentSeason ? (valueSeasons.find((v) => v.seasonNumber === currentSeason.number)?.value ?? computeValue({ position: player.position, matches: 0, won: 0, drawn: 0, goals: 0, assists: 0, cleanSheets: 0, potw: 0, totw: 0 })) : (valueSeasons[0]?.value ?? 0);
  const values = { current: currentValue, peak: Math.max(currentValue, ...valueSeasons.map((v) => v.value)), seasons: valueSeasons };

  // Rekabet: ortak puan (ilk satır) + mod bazında maç / G-M.
  const shared = getRating(db, playerId);
  const perMode = new Map(
    (db
      .prepare("SELECT m.mode, COUNT(*) AS n, SUM(CASE WHEN m.winner = mp.team THEN 1 ELSE 0 END) AS w FROM elo_match_players mp JOIN elo_matches m ON m.id = mp.match_id WHERE mp.player_id = ? AND m.status = 'final' GROUP BY m.mode")
      .all(playerId) as Array<{ mode: EloMode; n: number; w: number }>).map((r) => [r.mode, r]),
  );
  const elo: PlayerEloLine[] = [
    { mode: "rush", rating: shared.rating, matches: shared.matches, wins: shared.wins, losses: shared.losses, best: shared.best, rank: rankOf(db, playerId) },
    ...ALL_MODES.map((mode) => {
      const s = perMode.get(mode);
      return { mode, rating: shared.rating, matches: s?.n ?? 0, wins: s?.w ?? 0, losses: (s?.n ?? 0) - (s?.w ?? 0), best: shared.best, rank: null };
    }),
  ];

  return { player, current, career, seasons, recentMatches: recentMatches(lines, tournaments, player.gameName), teams, transfers, honours, elo, values, tournaments };
}

/** Sezonun oyuncu değer sıralaması: bu sezon bir takımda olan onaylı oyuncular (Transfermarkt "en değerli oyuncular"). */
export function seasonValueRanking(db: Database, guildId: string, season: Season, limit = 25): Array<{ playerId: number; gameName: string; gameId: string; position: Player["position"]; teamName: string; value: number }> {
  const rows = db
    .prepare(
      `SELECT p.id, a.name AS team_name FROM team_members m
       JOIN players p ON p.id = m.player_id JOIN team_applications a ON a.id = m.team_application_id
       WHERE m.season_id = ? AND p.guild_id = ? AND p.status = 'approved' AND a.status != 'rejected'`,
    )
    .all(season.id, guildId) as Array<{ id: number; team_name: string }>;
  const cache: HonourCache = new Map();
  const out = rows.flatMap((r) => {
    const player = findById(db, r.id);
    if (!player) return [];
    const memberships = membershipsOf(db, player.id);
    const lines = playerMatchLines(db, player.id, memberships);
    const v = seasonValues(db, player, lines, memberships, cache).find((x) => x.seasonNumber === season.number);
    return [{ playerId: player.id, gameName: player.gameName, gameId: player.gameId, position: player.position, teamName: r.team_name, value: v?.value ?? computeValue({ position: player.position, matches: 0, won: 0, drawn: 0, goals: 0, assists: 0, cleanSheets: 0, potw: 0, totw: 0 }) }];
  });
  return out.sort((a, b) => b.value - a.value || a.gameName.localeCompare(b.gameName)).slice(0, limit);
}

// ---------------------------------------------------------------- Takım profili

export interface TeamMatchLine {
  readonly round: number;
  readonly playRound: number;
  readonly isHome: boolean;
  readonly opponentName: string;
  readonly homeName: string;
  readonly awayName: string;
  readonly homeScore: number | null;
  readonly awayScore: number | null;
  readonly status: Match["status"];
  readonly result: ResultLetter | null;
  readonly forfeit: boolean;
  readonly unreported: boolean;
  /** Bu hafta kesinleşen saat (dakika, 20:00'den itibaren) */
  readonly timeMin: number | null;
}

export interface TeamResultSplit {
  readonly won: number;
  readonly drawn: number;
  readonly lost: number;
}

export interface TeamRosterLine {
  readonly player: RosterEntry;
  readonly position: Player["position"];
  readonly matches: number;
  readonly goals: number;
  readonly assists: number;
  readonly cleanSheets: number;
  /** Bu sezonki piyasa değeri (M €) */
  readonly value: number;
  /** Ortak ELO puanı; `matches` 0 → henüz ELO/Ranked maçı yok */
  readonly rush: { readonly rating: number; readonly matches: number };
}

export interface TeamProfile {
  readonly team: TeamApplication;
  readonly season: Season | null;
  readonly league: League | null;
  readonly captains: RosterEntry[];
  readonly roster: TeamRosterLine[];
  readonly standing: { readonly rank: number; readonly total: number; readonly row: StandingRow } | null;
  readonly form: ResultLetter[];
  readonly matches: TeamMatchLine[];
  readonly stats: {
    readonly total: TeamResultSplit;
    readonly home: TeamResultSplit;
    readonly away: TeamResultSplit;
    readonly played: number;
    readonly goalsFor: number;
    readonly goalsAgainst: number;
    readonly cleanSheets: number;
    readonly forfeitLosses: number;
    readonly unreported: number;
    readonly biggestWin: TeamMatchLine | null;
    readonly biggestLoss: TeamMatchLine | null;
  };
  readonly transfers: { readonly in: Array<{ at: string; playerName: string; kind: "transfer" | "forced" }>; readonly out: Array<{ at: string; playerName: string; kind: "captain" | "self" | "forced" }> };
  readonly history: Array<{ readonly seasonNumber: number; readonly leagueName: string; readonly rank: number; readonly total: number; readonly champion: boolean }>;
  readonly allTimeScorers: Array<{ readonly name: string; readonly goals: number; readonly assists: number }>;
  /** Kadro toplam piyasa değeri (M €) */
  readonly squadValue: number;
  /** Kadronun ELO özeti (ortak puan): yalnızca maç oynamış oyuncular sayılır */
  readonly squadElo: { readonly rated: number; readonly average: number | null; readonly best: { readonly name: string; readonly rating: number } | null };
}

function split(lines: readonly TeamMatchLine[]): TeamResultSplit {
  return { won: lines.filter((l) => l.result === "G").length, drawn: lines.filter((l) => l.result === "B").length, lost: lines.filter((l) => l.result === "M").length };
}

/** Ligdeki takımın (aktif/bekleyen ya da bu sezon bitmiş) ligi. */
function leagueOfTeam(db: Database, seasonId: number, teamId: number): League | null {
  const open = findLeagueForTeam(db, seasonId, teamId);
  if (open) return open;
  const row = db.prepare("SELECT league_id FROM league_teams WHERE team_application_id = ? AND status != 'replaced' ORDER BY league_id DESC LIMIT 1").get(teamId) as { league_id: number } | undefined;
  return row ? findLeagueById(db, row.league_id) : null;
}

export function loadTeamProfile(db: Database, teamId: number): TeamProfile | null {
  const team = findApplicationById(db, teamId);
  if (!team) return null;
  const season = getSeasonById(db, team.seasonId);
  const league = leagueOfTeam(db, team.seasonId, teamId);
  const roster = getRoster(db, teamId);
  const captains = roster.filter((m) => m.role !== "player");
  const name = (id: number) => findApplicationById(db, id)?.name ?? `#${id}`;

  // Maçlar (lig varsa): slot devri → devredilen takımın geçmişi de bu takımındır.
  const matches: TeamMatchLine[] = [];
  let standing: TeamProfile["standing"] = null;
  if (league) {
    const alias = slotAliases(db, league.id);
    const owner = (id: number) => alias.get(id) ?? id;
    const all = listMatches(db, league.id);
    for (const m of all) {
      const home = owner(m.homeTeamId);
      const away = owner(m.awayTeamId);
      if (home !== teamId && away !== teamId) continue;
      const isHome = home === teamId;
      const decided = m.status === "played" || m.status === "forfeit";
      const s = !decided && m.status === "scheduled" ? findScheduling(db, m.id) : null;
      matches.push({
        round: m.round, playRound: m.playRound, isHome, opponentName: name(isHome ? away : home), homeName: name(home), awayName: name(away),
        homeScore: m.homeScore, awayScore: m.awayScore, status: m.status,
        result: decided ? resultFor(teamId, { home_team_id: home, away_team_id: away, home_score: m.homeScore, away_score: m.awayScore, unreported: m.unreported ? 1 : 0 }) : null,
        forfeit: m.status === "forfeit", unreported: m.unreported,
        timeMin: s && (s.status === "agreed" || s.status === "auto") ? s.timeMin : null,
      });
    }
    matches.sort((a, b) => a.playRound - b.playRound || a.round - b.round);
    const teamIds = getLeagueTeamIds(db, league.id);
    const names = new Map(teamIds.map((id) => [id, name(id)]));
    const rows = computeStandings(teamIds, all.map((m) => ({ home: owner(m.homeTeamId), away: owner(m.awayTeamId), homeScore: m.homeScore, awayScore: m.awayScore, status: m.status, unreported: m.unreported })), names);
    const idx = rows.findIndex((r) => r.teamId === teamId);
    if (idx >= 0) standing = { rank: idx + 1, total: rows.length, row: rows[idx]! };
  }
  const decided = matches.filter((m) => m.result !== null || m.unreported);
  const withResult = decided.filter((m) => m.result !== null);
  const margin = (m: TeamMatchLine) => (m.homeScore ?? 0) - (m.awayScore ?? 0);
  const mine = (m: TeamMatchLine) => (m.isHome ? margin(m) : -margin(m));
  const wins = withResult.filter((m) => m.result === "G").sort((a, b) => mine(b) - mine(a));
  const losses = withResult.filter((m) => m.result === "M").sort((a, b) => mine(a) - mine(b));
  const stats: TeamProfile["stats"] = {
    total: split(withResult),
    home: split(withResult.filter((m) => m.isHome)),
    away: split(withResult.filter((m) => !m.isHome)),
    played: decided.length,
    goalsFor: withResult.reduce((s, m) => s + (m.isHome ? m.homeScore! : m.awayScore!), 0),
    goalsAgainst: withResult.reduce((s, m) => s + (m.isHome ? m.awayScore! : m.homeScore!), 0),
    cleanSheets: withResult.filter((m) => (m.isHome ? m.awayScore : m.homeScore) === 0).length,
    forfeitLosses: withResult.filter((m) => m.forfeit && m.result === "M").length,
    unreported: decided.filter((m) => m.unreported).length,
    biggestWin: wins[0] ?? null,
    biggestLoss: losses[0] ?? null,
  };

  // Kadro + bu ligdeki istatistikler.
  const totals = league ? leagueTotals(db, league.id) : [];
  const byPlayer = new Map(totals.map((t) => [t.playerId, t]));
  const seasonMatches = (playerId: number) => {
    const ms = membershipsOf(db, playerId).filter((m) => m.teamId === teamId);
    return decidedMatchesOfTeam(db, teamId).filter((row) => ms.some((m) => inInterval(row.played_at, m))).length;
  };
  const cache: HonourCache = new Map();
  const rosterLines: TeamRosterLine[] = roster.map((m) => {
    const p = findById(db, m.playerId);
    const t = byPlayer.get(m.playerId);
    let value = 0;
    if (p) {
      const ms = membershipsOf(db, p.id);
      const v = seasonValues(db, p, playerMatchLines(db, p.id, ms), ms, cache).find((x) => season && x.seasonNumber === season.number);
      value = v?.value ?? computeValue({ position: p.position, matches: 0, won: 0, drawn: 0, goals: 0, assists: 0, cleanSheets: 0, potw: 0, totw: 0 });
    }
    const rush = getRating(db, m.playerId);
    return { player: m, position: p?.position ?? null, matches: seasonMatches(m.playerId), goals: t?.goals ?? 0, assists: t?.assists ?? 0, cleanSheets: t?.cleanSheets ?? 0, value, rush: { rating: rush.rating, matches: rush.matches } };
  });
  const order: Record<string, number> = { gk: 0, def: 1, os: 2, fw: 3 };
  rosterLines.sort((a, b) => (order[a.position ?? "zz"] ?? 9) - (order[b.position ?? "zz"] ?? 9) || (a.player.role === "player" ? 1 : 0) - (b.player.role === "player" ? 1 : 0) || a.player.gameName.localeCompare(b.player.gameName));

  // Transferler.
  const pname = (id: number) => findById(db, id)?.gameName ?? `#${id}`;
  const transfers = {
    in: (db.prepare("SELECT player_id, kind, decided_at FROM transfers WHERE team_id = ? AND status = 'approved' ORDER BY decided_at DESC").all(teamId) as Array<{ player_id: number; kind: "transfer" | "forced"; decided_at: string }>).map((t) => ({ at: t.decided_at, playerName: pname(t.player_id), kind: t.kind })),
    out: (db.prepare("SELECT player_id, kind, created_at FROM releases WHERE team_id = ? ORDER BY created_at DESC").all(teamId) as Array<{ player_id: number; kind: "captain" | "self" | "forced"; created_at: string }>).map((r) => ({ at: r.created_at, playerName: pname(r.player_id), kind: r.kind })),
  };

  // Tarihçe: aynı adlı (name_key) takımın geçmiş sezonları (arşiv) ve tüm zamanlar gol kralları.
  const sameName = (db.prepare("SELECT id FROM team_applications WHERE guild_id = ? AND name_key = (SELECT name_key FROM team_applications WHERE id = ?)").all(team.guildId, teamId) as Array<{ id: number }>).map((r) => r.id);
  const idSet = new Set(sameName);
  const history = listArchives(db, team.guildId)
    .flatMap((a) => {
      const idx = a.standings.findIndex((r) => idSet.has(r.teamId));
      return idx >= 0 ? [{ seasonNumber: a.seasonNumber, leagueName: a.leagueName, rank: idx + 1, total: a.standings.length, champion: a.championTeamId !== null && idSet.has(a.championTeamId) }] : [];
    })
    .sort((a, b) => b.seasonNumber - a.seasonNumber);
  const allTimeScorers = (
    db
      .prepare(
        `SELECT p.game_name AS name, SUM(s.goals) AS goals, SUM(s.assists) AS assists
         FROM match_stats s JOIN match_reports r ON r.id = s.report_id JOIN players p ON p.id = s.player_id
         WHERE r.status = 'approved' AND s.team_id IN (${sameName.map(() => "?").join(",") || "NULL"})
         GROUP BY s.player_id HAVING goals > 0 ORDER BY goals DESC, assists DESC, p.game_name LIMIT 5`,
      )
      .all(...sameName) as Array<{ name: string; goals: number; assists: number }>
  ).map((r) => ({ name: r.name, goals: r.goals, assists: r.assists }));

  // Kadronun ELO özeti (ortak puan): yalnızca maç oynamış oyuncular.
  const rated = rosterLines.map((r) => ({ name: r.player.gameName, ...r.rush })).filter((r) => r.matches > 0);
  const best = rated.reduce<{ name: string; rating: number } | null>((acc, r) => (acc === null || r.rating > acc.rating ? { name: r.name, rating: r.rating } : acc), null);
  const squadElo = {
    rated: rated.length,
    average: rated.length > 0 ? Math.round(rated.reduce((s, r) => s + r.rating, 0) / rated.length) : null,
    best,
  };

  return {
    team, season, league, captains, roster: rosterLines, standing,
    form: withResult.slice(-5).map((m) => m.result!),
    matches, stats, transfers, history, allTimeScorers,
    squadValue: Math.round(rosterLines.reduce((s, r) => s + r.value, 0) * 100) / 100,
    squadElo,
  };
}

// ---------------------------------------------------------------- Arama (autocomplete)

export function searchPlayers(db: Database, guildId: string, query: string, limit = 25): Array<{ id: number; gameName: string; gameId: string; teamName: string | null }> {
  const q = `%${query.trim().replace(/[%_]/g, "")}%`;
  const rows = db
    .prepare(
      `SELECT p.id, p.game_name, p.game_id,
              (SELECT a.name FROM team_members m JOIN team_applications a ON a.id = m.team_application_id
                WHERE m.player_id = p.id AND a.status != 'rejected' ORDER BY m.season_id DESC LIMIT 1) AS team_name
       FROM players p WHERE p.guild_id = ? AND p.status = 'approved' AND (p.game_name LIKE ? OR p.game_id LIKE ?)
       ORDER BY p.game_name LIMIT ?`,
    )
    .all(guildId, q, q, limit) as Array<{ id: number; game_name: string; game_id: string; team_name: string | null }>;
  return rows.map((r) => ({ id: r.id, gameName: r.game_name, gameId: r.game_id, teamName: r.team_name }));
}

export function searchTeams(db: Database, seasonId: number, query: string, limit = 25): Array<{ id: number; name: string; status: string }> {
  const q = `%${query.trim().replace(/[%_]/g, "")}%`;
  const rows = db
    .prepare("SELECT id, name, status FROM team_applications WHERE season_id = ? AND status != 'rejected' AND name LIKE ? ORDER BY name LIMIT ?")
    .all(seasonId, q, limit) as Array<{ id: number; name: string; status: string }>;
  return rows;
}

