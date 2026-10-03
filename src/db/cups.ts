// Kupalar (UCL / UEL / UKL), kupa takımları ve kupa maçları. Tekillik veritabanı kısıtlarıyla:
//   - sezonda her kupa türünden bir tane (cups UNIQUE (season_id, kind))
//   - takım sezonda tek kupada (cup_teams UNIQUE (season_id, team_id))
// Durum geçişleri koşullu UPDATE ile yapılır; çift tıklamada ikinci çağrı false döner.

import type { CupFormat, CupKind, CupStage, GroupFixture, KnockoutStage, Tie } from "../kupa/format.ts";
import type { Database } from "./index.ts";

export type CupStatus = "setup" | "group" | "knockout" | "finished";

export interface Cup {
  readonly id: number;
  readonly guildId: string;
  readonly seasonId: number;
  readonly kind: CupKind;
  readonly status: CupStatus;
  /** Format henüz girilmediyse null */
  readonly format: CupFormat | null;
  readonly channelId: string | null;
  readonly currentMatchday: number;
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
  channel_id: string | null;
  current_matchday: number;
  live_groups_message_id: string | null;
  live_bracket_message_id: string | null;
  champion_team_id: number | null;
  created_by: string;
  started_at: string | null;
  finished_at: string | null;
}

const CUP_COLUMNS =
  "id, guild_id, season_id, kind, status, group_count, group_size, group_legs, advance_per_group, best_extra, channel_id, current_matchday, " +
  "live_groups_message_id, live_bracket_message_id, champion_team_id, created_by, started_at, finished_at";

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
    channelId: r.channel_id,
    currentMatchday: r.current_matchday,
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
  const row = db.prepare(`SELECT ${CUP_COLUMNS} FROM cups WHERE id = ?`).get(id) as CupRow | undefined;
  return row ? toCup(row) : null;
}

export function listCups(db: Database, seasonId: number): Cup[] {
  return (db.prepare(`SELECT ${CUP_COLUMNS} FROM cups WHERE season_id = ? ORDER BY id`).all(seasonId) as unknown as CupRow[]).map(toCup);
}

/** Sezonun o türdeki kupası; yoksa oluşturur (kurulum aşamasında). */
export function getOrCreateCup(db: Database, input: { guildId: string; seasonId: number; kind: CupKind; createdBy: string }): Cup {
  db.prepare("INSERT OR IGNORE INTO cups (guild_id, season_id, kind, created_by) VALUES (?, ?, ?, ?)").run(input.guildId, input.seasonId, input.kind, input.createdBy);
  const row = db.prepare(`SELECT ${CUP_COLUMNS} FROM cups WHERE season_id = ? AND kind = ?`).get(input.seasonId, input.kind) as unknown as CupRow;
  return toCup(row);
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

export function setCupChannel(db: Database, id: number, channelId: string): boolean {
  return db.prepare(`UPDATE cups SET channel_id = ?, updated_at = ${NOW} WHERE id = ? AND status != 'finished'`).run(channelId, id).changes > 0;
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

export interface CupMatch {
  readonly id: number;
  readonly cupId: number;
  readonly stage: CupStage;
  readonly groupNo: number | null;
  readonly matchday: number | null;
  readonly tieNo: number | null;
  readonly leg: number;
  readonly homeTeamId: number;
  readonly awayTeamId: number;
  readonly homeScore: number | null;
  readonly awayScore: number | null;
  readonly penHome: number | null;
  readonly penAway: number | null;
  readonly status: "scheduled" | "played";
  readonly resultMessageId: string | null;
}

interface MatchRow {
  id: number;
  cup_id: number;
  stage: CupStage;
  group_no: number | null;
  matchday: number | null;
  tie_no: number | null;
  leg: number;
  home_team_id: number;
  away_team_id: number;
  home_score: number | null;
  away_score: number | null;
  pen_home: number | null;
  pen_away: number | null;
  status: "scheduled" | "played";
  result_message_id: string | null;
}

const MATCH_COLUMNS =
  "id, cup_id, stage, group_no, matchday, tie_no, leg, home_team_id, away_team_id, home_score, away_score, pen_home, pen_away, status, result_message_id";

function toMatch(r: MatchRow): CupMatch {
  return {
    id: r.id,
    cupId: r.cup_id,
    stage: r.stage,
    groupNo: r.group_no,
    matchday: r.matchday,
    tieNo: r.tie_no,
    leg: r.leg,
    homeTeamId: r.home_team_id,
    awayTeamId: r.away_team_id,
    homeScore: r.home_score,
    awayScore: r.away_score,
    penHome: r.pen_home,
    penAway: r.pen_away,
    status: r.status,
    resultMessageId: r.result_message_id,
  };
}

export function listCupMatches(db: Database, cupId: number, stage?: CupStage): CupMatch[] {
  const rows = stage
    ? db.prepare(`SELECT ${MATCH_COLUMNS} FROM cup_matches WHERE cup_id = ? AND stage = ? ORDER BY matchday, group_no, tie_no, leg, id`).all(cupId, stage)
    : db.prepare(`SELECT ${MATCH_COLUMNS} FROM cup_matches WHERE cup_id = ? ORDER BY id`).all(cupId);
  return (rows as unknown as MatchRow[]).map(toMatch);
}

export function findCupMatchById(db: Database, id: number): CupMatch | null {
  const row = db.prepare(`SELECT ${MATCH_COLUMNS} FROM cup_matches WHERE id = ?`).get(id) as MatchRow | undefined;
  return row ? toMatch(row) : null;
}

/** Kupayı başlatır: grup fikstürü yazılır, durum 'group', 1. maç günü. Yalnızca kurulumdaki kupada (çift tıklamada false). */
export function startCup(db: Database, cupId: number, fixtures: readonly GroupFixture[]): boolean {
  db.exec("BEGIN");
  try {
    const r = db.prepare(`UPDATE cups SET status = 'group', current_matchday = 1, started_at = ${NOW}, updated_at = ${NOW} WHERE id = ? AND status = 'setup'`).run(cupId);
    if (r.changes === 0) {
      db.exec("ROLLBACK");
      return false;
    }
    const insert = db.prepare("INSERT INTO cup_matches (cup_id, stage, group_no, matchday, home_team_id, away_team_id) VALUES (?, 'group', ?, ?, ?, ?)");
    for (const f of fixtures) insert.run(cupId, f.groupNo, f.matchday, f.home, f.away);
    db.exec("COMMIT");
    return true;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

/** Sıradaki grup maç gününe geçer (yalnızca beklenen günden; çift çağrıda false). */
export function advanceMatchday(db: Database, cupId: number, from: number): boolean {
  return db.prepare(`UPDATE cups SET current_matchday = ?, updated_at = ${NOW} WHERE id = ? AND status = 'group' AND current_matchday = ?`).run(from + 1, cupId, from).changes > 0;
}

/**
 * Bir eleme turunu açar: eşleşmeler yazılır (rövanşlıda iki maç: 1. maç `first`'ün, rövanş `second`'ın evinde).
 * `expectStatus` beklenen kupa durumu (gruptan ilk tura geçişte 'group'); tur zaten açıksa false.
 */
export function openKnockoutRound(db: Database, cupId: number, stage: KnockoutStage, ties: readonly Tie[], legs: 1 | 2, expectStatus: "group" | "knockout"): boolean {
  db.exec("BEGIN");
  try {
    const exists = db.prepare("SELECT 1 FROM cup_matches WHERE cup_id = ? AND stage = ? LIMIT 1").get(cupId, stage);
    const r = exists ? { changes: 0 } : db.prepare(`UPDATE cups SET status = 'knockout', updated_at = ${NOW} WHERE id = ? AND status = ?`).run(cupId, expectStatus);
    if (r.changes === 0) {
      db.exec("ROLLBACK");
      return false;
    }
    const insert = db.prepare("INSERT INTO cup_matches (cup_id, stage, tie_no, leg, home_team_id, away_team_id) VALUES (?, ?, ?, ?, ?, ?)");
    for (const t of ties) {
      insert.run(cupId, stage, t.tieNo, 1, t.first, t.second);
      if (legs === 2) insert.run(cupId, stage, t.tieNo, 2, t.second, t.first);
    }
    db.exec("COMMIT");
    return true;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

/** Sonuç girer / düzeltir. Kupa bitmişse ya da maçın turu artık güncel değilse çağıran engeller. */
export function setCupMatchResult(db: Database, matchId: number, r: { home: number; away: number; penHome: number | null; penAway: number | null; by: string }): boolean {
  return (
    db
      .prepare(
        `UPDATE cup_matches SET home_score = ?, away_score = ?, pen_home = ?, pen_away = ?, status = 'played', entered_by = ?, entered_at = ${NOW}
         WHERE id = ? AND cup_id IN (SELECT id FROM cups WHERE status IN ('group', 'knockout'))`,
      )
      .run(r.home, r.away, r.penHome, r.penAway, r.by, matchId).changes > 0
  );
}

export function setCupMatchResultMessageId(db: Database, matchId: number, messageId: string): void {
  db.prepare("UPDATE cup_matches SET result_message_id = ? WHERE id = ?").run(messageId, matchId);
}

export function finishCup(db: Database, cupId: number, championTeamId: number): boolean {
  return (
    db.prepare(`UPDATE cups SET status = 'finished', champion_team_id = ?, finished_at = ${NOW}, updated_at = ${NOW} WHERE id = ? AND status = 'knockout'`).run(championTeamId, cupId)
      .changes > 0
  );
}
