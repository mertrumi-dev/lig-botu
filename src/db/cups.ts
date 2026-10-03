// Kupalar (UCL / UEL / UKL), kupa takımları ve kupa maçları. Tekillik veritabanı kısıtlarıyla:
//   - sezonda her kupa türünden bir tane (cups UNIQUE (season_id, kind))
//   - takım sezonda tek kupada (cup_teams UNIQUE (season_id, team_id))
// Her kupanın arkasında bir lig satırı (leagues.cup_id) vardır: maçlar matches tablosunda, ligdeki gibi oynanır (günlük paylaşım,
// saat ayarlama, kaptan bildirimi, yetkili onayı). Kupaya özel bilgi cup_match_info'da.
// Durum geçişleri koşullu UPDATE ile yapılır; çift tıklamada ikinci çağrı false döner.

import type { CupFormat, CupKind, CupStage, GroupFixture, KnockoutStage, Tie } from "../kupa/format.ts";
import { CUPS } from "../kupa/format.ts";
import type { Database } from "./index.ts";
import { findLeagueById, type League } from "./leagues.ts";
import type { MatchStatus } from "./matches.ts";

export type CupStatus = "setup" | "group" | "knockout" | "finished";

export interface Cup {
  readonly id: number;
  readonly guildId: string;
  readonly seasonId: number;
  readonly kind: CupKind;
  readonly status: CupStatus;
  /** Format henüz girilmediyse null */
  readonly format: CupFormat | null;
  /** Maç motoru lig satırı (kanallar, günlük paylaşım) */
  readonly leagueId: number;
  readonly liveGroupsMessageId: string | null;
  readonly liveBracketMessageId: string | null;
  readonly championTeamId: number | null;
  readonly createdBy: string;
  readonly startedAt: string | null;
  readonly finishedAt: string | null;
}

interface CupRow {
  id: number;
  guild_id: string;
  season_id: number;
  kind: CupKind;
  status: CupStatus;
  group_count: number | null;
  group_size: number | null;
  group_legs: number;
  advance_per_group: number | null;
  best_extra: number;
  league_id: number;
  live_groups_message_id: string | null;
  live_bracket_message_id: string | null;
  champion_team_id: number | null;
  created_by: string;
  started_at: string | null;
  finished_at: string | null;
}

const CUP_COLUMNS =
  "c.id, c.guild_id, c.season_id, c.kind, c.status, c.group_count, c.group_size, c.group_legs, c.advance_per_group, c.best_extra, l.id AS league_id, " +
  "c.live_groups_message_id, c.live_bracket_message_id, c.champion_team_id, c.created_by, c.started_at, c.finished_at";
const CUP_FROM = "cups c JOIN leagues l ON l.cup_id = c.id";

function toCup(r: CupRow): Cup {
  const format: CupFormat | null =
    r.group_count !== null && r.group_size !== null && r.advance_per_group !== null
      ? { groupCount: r.group_count, groupSize: r.group_size, groupLegs: r.group_legs === 2 ? 2 : 1, advancePerGroup: r.advance_per_group, bestExtra: r.best_extra }
      : null;
  return {
    id: r.id,
    guildId: r.guild_id,
    seasonId: r.season_id,
    kind: r.kind,
    status: r.status,
    format,
    leagueId: r.league_id,
    liveGroupsMessageId: r.live_groups_message_id,
    liveBracketMessageId: r.live_bracket_message_id,
    championTeamId: r.champion_team_id,
    createdBy: r.created_by,
    startedAt: r.started_at,
    finishedAt: r.finished_at,
  };
}

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

export function findCupById(db: Database, id: number): Cup | null {
  const row = db.prepare(`SELECT ${CUP_COLUMNS} FROM ${CUP_FROM} WHERE c.id = ?`).get(id) as CupRow | undefined;
  return row ? toCup(row) : null;
}

export function listCups(db: Database, seasonId: number): Cup[] {
  return (db.prepare(`SELECT ${CUP_COLUMNS} FROM ${CUP_FROM} WHERE c.season_id = ? ORDER BY c.id`).all(seasonId) as unknown as CupRow[]).map(toCup);
}

/** Kupanın maç motoru lig satırı (kanallar burada). */
export function cupLeague(db: Database, cup: Pick<Cup, "leagueId">): League {
  return findLeagueById(db, cup.leagueId)!;
}

/** Sezonun o türdeki kupası; yoksa (lig satırıyla birlikte) oluşturur. Lig satırı kanallar için baştan vardır ('waiting'). */
export function getOrCreateCup(db: Database, input: { guildId: string; seasonId: number; kind: CupKind; createdBy: string }): Cup {
  db.exec("BEGIN");
  try {
    db.prepare("INSERT OR IGNORE INTO cups (guild_id, season_id, kind, created_by) VALUES (?, ?, ?, ?)").run(input.guildId, input.seasonId, input.kind, input.createdBy);
    const { id } = db.prepare("SELECT id FROM cups WHERE season_id = ? AND kind = ?").get(input.seasonId, input.kind) as { id: number };
    db.prepare(
      `INSERT INTO leagues (guild_id, season_id, name, name_key, team_count, fixture_channel_id, standings_channel_id, status, created_by, cup_id)
       SELECT ?, ?, ?, ?, 0, '', '', 'waiting', ?, ? WHERE NOT EXISTS (SELECT 1 FROM leagues WHERE cup_id = ?)`,
    ).run(input.guildId, input.seasonId, CUPS[input.kind].name, `kupa:${input.kind}`, input.createdBy, id, id);
    db.exec("COMMIT");
    return findCupById(db, id)!;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

/** Format değişince kura sıfırlanır (gruplar yeni formata göre yeniden çekilmeli). Yalnızca kurulumda. */
export function setCupFormat(db: Database, id: number, f: CupFormat): boolean {
  db.exec("BEGIN");
  try {
    const r = db
      .prepare(
        `UPDATE cups SET group_count = ?, group_size = ?, group_legs = ?, advance_per_group = ?, best_extra = ?, updated_at = ${NOW}
         WHERE id = ? AND status = 'setup'`,
      )
      .run(f.groupCount, f.groupSize, f.groupLegs, f.advancePerGroup, f.bestExtra, id);
    if (r.changes > 0) db.prepare("UPDATE cup_teams SET group_no = NULL WHERE cup_id = ?").run(id);
    db.exec("COMMIT");
    return r.changes > 0;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

export function setLiveGroupsMessageId(db: Database, id: number, messageId: string): void {
  db.prepare("UPDATE cups SET live_groups_message_id = ? WHERE id = ?").run(messageId, id);
}

export function setLiveBracketMessageId(db: Database, id: number, messageId: string): void {
  db.prepare("UPDATE cups SET live_bracket_message_id = ? WHERE id = ?").run(messageId, id);
}

// ---------------------------------------------------------------- Takımlar

export interface CupTeam {
  readonly teamId: number;
  readonly sourceLeagueId: number | null;
  readonly groupNo: number | null;
}

export function listCupTeams(db: Database, cupId: number): CupTeam[] {
  return (db.prepare("SELECT team_id, source_league_id, group_no FROM cup_teams WHERE cup_id = ? ORDER BY group_no, team_id").all(cupId) as Array<{
    team_id: number;
    source_league_id: number | null;
    group_no: number | null;
  }>).map((r) => ({ teamId: r.team_id, sourceLeagueId: r.source_league_id, groupNo: r.group_no }));
}

/** Sezonda herhangi bir kupadaki takımlar → kupa ID. */
export function teamsInCups(db: Database, seasonId: number): Map<number, number> {
  const rows = db.prepare("SELECT team_id, cup_id FROM cup_teams WHERE season_id = ?").all(seasonId) as Array<{ team_id: number; cup_id: number }>;
  return new Map(rows.map((r) => [r.team_id, r.cup_id]));
}

export class TeamInOtherCupError extends Error {
  override readonly name = "TeamInOtherCupError";
  readonly teamId: number;
  constructor(teamId: number) {
    super(`Takım başka bir kupada: ${teamId}`);
    this.teamId = teamId;
  }
}

/**
 * Kupanın bir ligden gelen takımlarını verilen kümeyle değiştirir (sourceLeagueId null = ligsiz takımlar). Kura sıfırlanır.
 * Yalnızca kurulumda; başka kupadaki takım eklenmeye çalışılırsa TeamInOtherCupError.
 */
export function setCupTeamsFromLeague(db: Database, cupId: number, sourceLeagueId: number | null, teamIds: readonly number[]): boolean {
  db.exec("BEGIN");
  try {
    const cup = db.prepare("SELECT season_id, status FROM cups WHERE id = ?").get(cupId) as { season_id: number; status: CupStatus } | undefined;
    if (!cup || cup.status !== "setup") {
      db.exec("ROLLBACK");
      return false;
    }
    if (sourceLeagueId === null) db.prepare("DELETE FROM cup_teams WHERE cup_id = ? AND source_league_id IS NULL").run(cupId);
    else db.prepare("DELETE FROM cup_teams WHERE cup_id = ? AND source_league_id = ?").run(cupId, sourceLeagueId);
    const insert = db.prepare("INSERT INTO cup_teams (cup_id, season_id, team_id, source_league_id) VALUES (?, ?, ?, ?)");
    for (const id of teamIds) {
      try {
        insert.run(cupId, cup.season_id, id, sourceLeagueId);
      } catch (err) {
        if (String((err as Error).message).includes("UNIQUE")) throw new TeamInOtherCupError(id);
        throw err;
      }
    }
    db.prepare("UPDATE cup_teams SET group_no = NULL WHERE cup_id = ?").run(cupId);
    db.exec("COMMIT");
    return true;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

/** Kura sonucu: takım → grup. Yalnızca kurulumda. */
export function setCupGroups(db: Database, cupId: number, groups: ReadonlyMap<number, number>): boolean {
  db.exec("BEGIN");
  try {
    const ok = (db.prepare("SELECT status FROM cups WHERE id = ?").get(cupId) as { status: CupStatus } | undefined)?.status === "setup";
    if (!ok) {
      db.exec("ROLLBACK");
      return false;
    }
    const upd = db.prepare("UPDATE cup_teams SET group_no = ? WHERE cup_id = ? AND team_id = ?");
    for (const [teamId, groupNo] of groups) upd.run(groupNo, cupId, teamId);
    db.exec("COMMIT");
    return true;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

/** Grup no → takımlar (kura çekilmiş takımlar). */
export function cupGroups(db: Database, cupId: number): Map<number, number[]> {
  const out = new Map<number, number[]>();
  for (const t of listCupTeams(db, cupId)) {
    if (t.groupNo === null) continue;
    out.set(t.groupNo, [...(out.get(t.groupNo) ?? []), t.teamId]);
  }
  return out;
}

// ---------------------------------------------------------------- Maçlar

/** Kupa maçı: matches satırı + kupa bilgisi. Skorlar yalnızca sonuçlanmış (played / forfeit) maçta dolu. */
export interface CupMatch {
  readonly id: number;
  readonly cupId: number;
  readonly stage: CupStage;
  readonly groupNo: number | null;
  /** Grup maç günü (= hafta); elemede de günlük sırası */
  readonly round: number;
  readonly playRound: number;
  readonly tieNo: number | null;
  readonly leg: number;
  readonly homeTeamId: number;
  readonly awayTeamId: number;
  readonly homeScore: number | null;
  readonly awayScore: number | null;
  /** Eşleşme berabere kaldıysa (bitirici maç bildirilmedi) yetkilinin seçtiği turu geçen takım; normalde null. */
  readonly decidedWinner: number | null;
  readonly status: MatchStatus;
  readonly unreported: boolean;
}

interface MatchRow {
  id: number;
  cup_id: number;
  stage: CupStage;
  group_no: number | null;
  round: number;
  play_round: number | null;
  tie_no: number | null;
  leg: number;
  home_team_id: number;
  away_team_id: number;
  home_score: number | null;
  away_score: number | null;
  winner_team_id: number | null;
  status: MatchStatus;
  unreported: number;
}

const MATCH_SELECT = `SELECT m.id, i.cup_id, i.stage, i.group_no, m.round, m.play_round, i.tie_no, i.leg, m.home_team_id, m.away_team_id,
  m.home_score, m.away_score, i.winner_team_id, m.status, m.unreported
  FROM cup_match_info i JOIN matches m ON m.id = i.match_id`;

/** Sonuçlanmış maç: puan tablosu / eşleşme hesabına girer. */
export const isDecided = (m: Pick<CupMatch, "status" | "homeScore" | "awayScore">) => (m.status === "played" || m.status === "forfeit") && m.homeScore !== null && m.awayScore !== null;

function toMatch(r: MatchRow): CupMatch {
  const decided = (r.status === "played" || r.status === "forfeit") && r.home_score !== null && r.away_score !== null;
  return {
    id: r.id,
    cupId: r.cup_id,
    stage: r.stage,
    groupNo: r.group_no,
    round: r.round,
    playRound: r.play_round ?? r.round,
    tieNo: r.tie_no,
    leg: r.leg,
    homeTeamId: r.home_team_id,
    awayTeamId: r.away_team_id,
    homeScore: decided ? r.home_score : null,
    awayScore: decided ? r.away_score : null,
    decidedWinner: r.winner_team_id,
    status: r.status,
    unreported: r.unreported === 1,
  };
}

export function listCupMatches(db: Database, cupId: number, stage?: CupStage): CupMatch[] {
  const rows = stage
    ? db.prepare(`${MATCH_SELECT} WHERE i.cup_id = ? AND i.stage = ? ORDER BY m.round, i.group_no, i.tie_no, i.leg, m.id`).all(cupId, stage)
    : db.prepare(`${MATCH_SELECT} WHERE i.cup_id = ? ORDER BY m.round, i.group_no, i.tie_no, m.id`).all(cupId);
  return (rows as unknown as MatchRow[]).map(toMatch);
}

export function findCupMatchById(db: Database, matchId: number): CupMatch | null {
  const row = db.prepare(`${MATCH_SELECT} WHERE m.id = ?`).get(matchId) as MatchRow | undefined;
  return row ? toMatch(row) : null;
}

const INSERT_CUP_MATCH = "INSERT INTO matches (league_id, round, half, home_team_id, away_team_id) VALUES (?, ?, ?, ?, ?)";
const INSERT_INFO = "INSERT INTO cup_match_info (match_id, cup_id, stage, group_no, tie_no, leg) VALUES (?, ?, ?, ?, ?, ?)";

/**
 * Kupayı başlatır: grup fikstürü maç olarak yazılır (hafta = maç günü), kupa 'group', lig satırı 'active' ve ilk paylaşım
 * zamanı ayarlanır (02:00 döngüsü 1. maç gününü atar). Yalnızca kurulumdaki kupada (çift tıklamada false).
 */
export function startCup(db: Database, cupId: number, fixtures: readonly GroupFixture[], teamCount: number, firstPostAt: Date): boolean {
  db.exec("BEGIN");
  try {
    const r = db.prepare(`UPDATE cups SET status = 'group', started_at = ${NOW}, updated_at = ${NOW} WHERE id = ? AND status = 'setup'`).run(cupId);
    if (r.changes === 0) {
      db.exec("ROLLBACK");
      return false;
    }
    const league = db
      .prepare(
        `UPDATE leagues SET status = 'active', team_count = ?, started_at = ${NOW}, next_post_at = ?, last_posted_round = 0, updated_at = ${NOW}
         WHERE cup_id = ? AND status = 'waiting' RETURNING id`,
      )
      .get(teamCount, firstPostAt.toISOString(), cupId) as { id: number } | undefined;
    if (!league) throw new Error(`Kupa lig satırı bulunamadı ya da başlamış: ${cupId}`);
    const insert = db.prepare(INSERT_CUP_MATCH);
    const info = db.prepare(INSERT_INFO);
    for (const f of fixtures) {
      const id = Number(insert.run(league.id, f.matchday, f.half, f.home, f.away).lastInsertRowid);
      info.run(id, cupId, "group", f.groupNo, null, 1);
    }
    db.exec("COMMIT");
    return true;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

/**
 * Bir eleme turunu açar: eşleşmeler maç olarak yazılır, kupanın son gününden sonraki günlere (1. maç bir gün, rövanş ertesi gün;
 * 1. maç `first`'ün, rövanş `second`'ın evinde). Günlük paylaşım durmuşsa (grup/tur bitmiş) `nextPostAt`'ten devam eder.
 * `expectStatus` beklenen kupa durumu (gruptan ilk tura geçişte 'group'); tur zaten açıksa false.
 */
export function openKnockoutRound(
  db: Database,
  cupId: number,
  stage: KnockoutStage,
  ties: readonly Tie[],
  legs: 1 | 2,
  expectStatus: "group" | "knockout",
  nextPostAt: Date,
): boolean {
  db.exec("BEGIN");
  try {
    const exists = db.prepare("SELECT 1 FROM cup_match_info WHERE cup_id = ? AND stage = ? LIMIT 1").get(cupId, stage);
    const r = exists ? { changes: 0 } : db.prepare(`UPDATE cups SET status = 'knockout', updated_at = ${NOW} WHERE id = ? AND status = ?`).run(cupId, expectStatus);
    if (r.changes === 0) {
      db.exec("ROLLBACK");
      return false;
    }
    const league = db.prepare("SELECT id FROM leagues WHERE cup_id = ? AND status = 'active'").get(cupId) as { id: number } | undefined;
    if (!league) throw new Error(`Kupa lig satırı aktif değil: ${cupId}`);
    const base = (db.prepare("SELECT COALESCE(MAX(round), 0) AS r FROM matches WHERE league_id = ?").get(league.id) as { r: number }).r;
    const insert = db.prepare(INSERT_CUP_MATCH);
    const info = db.prepare(INSERT_INFO);
    for (const t of ties) {
      info.run(Number(insert.run(league.id, base + 1, 2, t.first, t.second).lastInsertRowid), cupId, stage, null, t.tieNo, 1);
      if (legs === 2) info.run(Number(insert.run(league.id, base + 2, 2, t.second, t.first).lastInsertRowid), cupId, stage, null, t.tieNo, 2);
    }
    db.prepare(`UPDATE leagues SET next_post_at = COALESCE(next_post_at, ?), updated_at = ${NOW} WHERE id = ?`).run(nextPostAt.toISOString(), league.id);
    db.exec("COMMIT");
    return true;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

/** Berabere kalan eşleşmede turu geçen takımı yazar (eşleşmeyi bitiren maça). Yalnızca eleme sürerken ve takım o maçtaysa. */
export function setCupTieWinner(db: Database, matchId: number, teamId: number): boolean {
  return (
    db
      .prepare(
        `UPDATE cup_match_info SET winner_team_id = ? WHERE match_id = ? AND cup_id IN (SELECT id FROM cups WHERE status = 'knockout')
           AND ? IN (SELECT home_team_id FROM matches WHERE id = ? UNION SELECT away_team_id FROM matches WHERE id = ?)`,
      )
      .run(teamId, matchId, teamId, matchId, matchId).changes > 0
  );
}

/** Kupayı bitirir: şampiyon yazılır, lig satırı kapanır (günlük paylaşım durur). */
export function finishCup(db: Database, cupId: number, championTeamId: number): boolean {
  db.exec("BEGIN");
  try {
    const r = db.prepare(`UPDATE cups SET status = 'finished', champion_team_id = ?, finished_at = ${NOW}, updated_at = ${NOW} WHERE id = ? AND status = 'knockout'`).run(championTeamId, cupId);
    if (r.changes > 0) {
      db.prepare(`UPDATE leagues SET status = 'finished', next_post_at = NULL, finished_at = ${NOW}, updated_at = ${NOW} WHERE cup_id = ?`).run(cupId);
    }
    db.exec("COMMIT");
    return r.changes > 0;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

/** Lig satırı → kupa ID'si (normal ligde null). */
export function cupIdOfLeague(db: Database, leagueId: number): number | null {
  return (db.prepare("SELECT cup_id FROM leagues WHERE id = ?").get(leagueId) as { cup_id: number | null } | undefined)?.cup_id ?? null;
}
