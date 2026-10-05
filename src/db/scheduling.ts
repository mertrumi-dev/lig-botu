// Saat ayarlama deposu: maç başına durum (match_scheduling), saat teklifleri (match_proposals) ve devre hakları (team_rights_used).
// Kurallar burada veritabanı işlemleriyle garanti edilir: takım başına en fazla 3 teklif, yalnızca 'open' maçta işlem,
// kabul yalnızca rakibin son teklifine, ertelenen maç tekrar ertelenmez. Zaman kararları (süre, ortalama) saat/time.ts'de.

import type { Database } from "./index.ts";

export type SchedulingStatus = "open" | "agreed" | "auto" | "forfeit" | "postponed" | "expired";
export type RightKind = "hukmen" | "ertele";

export interface MatchScheduling {
  readonly matchId: number;
  readonly leagueId: number;
  readonly playRound: number;
  readonly status: SchedulingStatus;
  readonly deadlineAt: string;
  readonly timeMin: number | null;
  readonly resolvedTeamId: number | null;
  readonly resolvedBy: string | null;
  readonly resolvedAt: string | null;
  readonly messageChannelId: string | null;
  readonly messageId: string | null;
  /** Maçın konusu (thread) */
  readonly threadId: string | null;
  /** Hükmen sonucunun sonuç kanalındaki mesajı */
  readonly resultMessageId: string | null;
  /** Bekleyen karşılıklı erteleme talebi (talep eden takım / zamanı / kişi) */
  readonly postponeRequestedBy: number | null;
  readonly postponeRequestedAt: string | null;
  readonly postponeRequestedUser: string | null;
  /** Saat yetkili tarafından atandı ('agreed' ile birlikte; TYL kural 2.1) */
  readonly staffSet: boolean;
}

export interface Proposal {
  readonly id: number;
  readonly matchId: number;
  readonly teamId: number;
  readonly timeMin: number;
  readonly proposedBy: string;
  readonly createdAt: string;
}

interface Row {
  match_id: number;
  league_id: number;
  play_round: number;
  status: SchedulingStatus;
  deadline_at: string;
  time_min: number | null;
  resolved_team_id: number | null;
  resolved_by: string | null;
  resolved_at: string | null;
  message_channel_id: string | null;
  message_id: string | null;
  thread_id: string | null;
  result_message_id: string | null;
  postpone_requested_by: number | null;
  postpone_requested_at: string | null;
  postpone_requested_user: string | null;
  staff_set: number;
}

interface ProposalRow {
  id: number;
  match_id: number;
  team_id: number;
  time_min: number;
  proposed_by: string;
  created_at: string;
}

const COLUMNS =
  "match_id, league_id, play_round, status, deadline_at, time_min, resolved_team_id, resolved_by, resolved_at, message_channel_id, message_id, thread_id, result_message_id, postpone_requested_by, postpone_requested_at, postpone_requested_user, staff_set";
const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";
/** Maç daha önce ertelenmedi: telafi günü maçı kendi haftasına geri alsa da (play_round = round) erteleme kaydı durur. */
const NEVER_POSTPONED = (matchIdSql: string) => `NOT EXISTS (SELECT 1 FROM team_rights_used r WHERE r.match_id = ${matchIdSql} AND r.kind = 'ertele')`;

function toScheduling(r: Row): MatchScheduling {
  return {
    matchId: r.match_id,
    leagueId: r.league_id,
    playRound: r.play_round,
    status: r.status,
    deadlineAt: r.deadline_at,
    timeMin: r.time_min,
    resolvedTeamId: r.resolved_team_id,
    resolvedBy: r.resolved_by,
    resolvedAt: r.resolved_at,
    messageChannelId: r.message_channel_id,
    messageId: r.message_id,
    threadId: r.thread_id,
    resultMessageId: r.result_message_id,
    postponeRequestedBy: r.postpone_requested_by,
    postponeRequestedAt: r.postpone_requested_at,
    postponeRequestedUser: r.postpone_requested_user,
    staffSet: r.staff_set === 1,
  };
}

function toProposal(r: ProposalRow): Proposal {
  return { id: r.id, matchId: r.match_id, teamId: r.team_id, timeMin: r.time_min, proposedBy: r.proposed_by, createdAt: r.created_at };
}

export function findScheduling(db: Database, matchId: number): MatchScheduling | null {
  const row = db.prepare(`SELECT ${COLUMNS} FROM match_scheduling WHERE match_id = ?`).get(matchId) as Row | undefined;
  return row ? toScheduling(row) : null;
}

/** Süresi dolmuş, hâlâ açık maçlar (tüm ligler). */
export function listDueScheduling(db: Database, now: Date): MatchScheduling[] {
  const rows = db
    .prepare(`SELECT ${COLUMNS} FROM match_scheduling WHERE status = 'open' AND deadline_at <= ? ORDER BY league_id, match_id`)
    .all(now.toISOString()) as unknown as Row[];
  return rows.map(toScheduling);
}

/** Ligde belirli haftada açık kalan maçlar (hafta kapanırken zorla karara bağlanır). */
export function listOpenScheduling(db: Database, leagueId: number, playRound: number): MatchScheduling[] {
  const rows = db
    .prepare(`SELECT ${COLUMNS} FROM match_scheduling WHERE league_id = ? AND play_round = ? AND status = 'open' ORDER BY match_id`)
    .all(leagueId, playRound) as unknown as Row[];
  return rows.map(toScheduling);
}

/**
 * Hafta paylaşılınca o hafta OYNANACAK (ertelenip kayanlar dahil) oynanmamış maçlar için saat ayarlamayı açar.
 * Ertelenen maçın önceki teklifleri silinir (yeni haftada sıfırdan). Açılan maç ID'lerini döner.
 */
export function openScheduling(db: Database, leagueId: number, playRound: number, deadline: Date): number[] {
  const matches = db
    .prepare("SELECT id FROM matches WHERE league_id = ? AND COALESCE(play_round, round) = ? AND status = 'scheduled' ORDER BY round, id")
    .all(leagueId, playRound) as Array<{ id: number }>;
  const ids = matches.map((m) => m.id);
  openSchedulingFor(db, ids, leagueId, playRound, deadline);
  return ids;
}

/** Verilen maçlar için saat ayarlamayı sıfırdan açar (teklifler silinir, durum 'open'). Hafta açılışı ve telafi günü kullanır. */
export function openSchedulingFor(db: Database, matchIds: readonly number[], leagueId: number, playRound: number, deadline: Date): void {
  const upsert = db.prepare(
    `INSERT INTO match_scheduling (match_id, league_id, play_round, status, deadline_at)
     VALUES (?, ?, ?, 'open', ?)
     ON CONFLICT (match_id) DO UPDATE SET play_round = excluded.play_round, status = 'open', deadline_at = excluded.deadline_at,
       time_min = NULL, resolved_team_id = NULL, resolved_by = NULL, resolved_at = NULL, message_channel_id = NULL, message_id = NULL,
       thread_id = NULL, result_message_id = NULL, postpone_requested_by = NULL, postpone_requested_at = NULL, postpone_requested_user = NULL,
       staff_set = 0, opened_at = ${NOW}`,
  );
  const clear = db.prepare("DELETE FROM match_proposals WHERE match_id = ?");
  db.exec("BEGIN");
  try {
    for (const id of matchIds) {
      clear.run(id);
      upsert.run(id, leagueId, playRound, deadline.toISOString());
    }
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

/**
 * Yetkili saat atar (TYL kural 2.1: taraflar anlaşamazsa saat yönetim belirler). Açık, anlaşılmış, otomatik ya da süresi dolmuş
 * (teklifsiz) ve henüz oynanmamış maçta; bekleyen erteleme talebi düşer. Hükmen/ertelenmiş maçta olmaz → false.
 */
export function setStaffTime(db: Database, matchId: number, timeMin: number, by: string): boolean {
  const r = db
    .prepare(
      `UPDATE match_scheduling
       SET status = 'agreed', time_min = ?, resolved_team_id = NULL, resolved_by = ?, resolved_at = ${NOW}, staff_set = 1,
           postpone_requested_by = NULL, postpone_requested_at = NULL, postpone_requested_user = NULL
       WHERE match_id = ? AND status IN ('open', 'agreed', 'auto', 'expired')
         AND EXISTS (SELECT 1 FROM matches WHERE id = match_scheduling.match_id AND status = 'scheduled')`,
    )
    .run(timeMin, by, matchId);
  return r.changes > 0;
}

export function listProposals(db: Database, matchId: number): Proposal[] {
  const rows = db
    .prepare("SELECT id, match_id, team_id, time_min, proposed_by, created_at FROM match_proposals WHERE match_id = ? ORDER BY id")
    .all(matchId) as unknown as ProposalRow[];
  return rows.map(toProposal);
}

export class SchedulingError extends Error {
  override readonly name = "SchedulingError";
  readonly code: "closed" | "no_rights" | "not_latest" | "own_proposal";
  constructor(code: SchedulingError["code"], message: string) {
    super(message);
    this.code = code;
  }
}

export interface ProposalResult {
  readonly proposal: Proposal;
  /** Bu ilk teklifti ve süre uzatıldı (yeni süre). */
  readonly extendedTo: Date | null;
  /** İki takım da hakkını bitirdi: anlaşma yok, ortası alınmalı. */
  readonly exhausted: boolean;
}

/**
 * Teklif ekler. Tek işlem: maç açık olmalı, takımın hakkı kalmış olmalı. İlk teklif süre bitimine `extendWithinMs`'den
 * az kala geldiyse süre `extendByMs` uzatılır. İki takım da `perTeam` teklifi bitirdiyse `exhausted` döner.
 */
export function addProposal(
  db: Database,
  matchId: number,
  teamId: number,
  timeMin: number,
  proposedBy: string,
  opts: { perTeam: number; now: Date; extendWithinMs: number; extendByMs: number },
): ProposalResult {
  db.exec("BEGIN");
  try {
    const s = findScheduling(db, matchId);
    if (!s || s.status !== "open") throw new SchedulingError("closed", "Bu maç için saat ayarlama açık değil.");
    const all = listProposals(db, matchId);
    const mine = all.filter((p) => p.teamId === teamId).length;
    if (mine >= opts.perTeam) throw new SchedulingError("no_rights", `Teklif hakkın bitti (${opts.perTeam}/${opts.perTeam}).`);
    const r = db.prepare("INSERT INTO match_proposals (match_id, team_id, time_min, proposed_by) VALUES (?, ?, ?, ?)").run(matchId, teamId, timeMin, proposedBy);
    const id = Number(r.lastInsertRowid);

    let extendedTo: Date | null = null;
    if (all.length === 0) {
      const deadline = new Date(s.deadlineAt);
      if (opts.now.getTime() >= deadline.getTime() - opts.extendWithinMs) {
        extendedTo = new Date(deadline.getTime() + opts.extendByMs);
        db.prepare("UPDATE match_scheduling SET deadline_at = ? WHERE match_id = ?").run(extendedTo.toISOString(), matchId);
      }
    }
    const others = all.filter((p) => p.teamId !== teamId).length;
    const exhausted = mine + 1 >= opts.perTeam && others >= opts.perTeam;
    db.exec("COMMIT");
    const row = db.prepare("SELECT id, match_id, team_id, time_min, proposed_by, created_at FROM match_proposals WHERE id = ?").get(id) as unknown as ProposalRow;
    return { proposal: toProposal(row), extendedTo, exhausted };
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

/** Rakibin SON teklifini kabul eder → 'agreed'. Teklif eskimişse not_latest, kendi teklifiyse own_proposal. */
export function acceptProposal(db: Database, matchId: number, proposalId: number, teamId: number, by: string): Proposal {
  db.exec("BEGIN");
  try {
    const s = findScheduling(db, matchId);
    if (!s || s.status !== "open") throw new SchedulingError("closed", "Bu maç için saat ayarlama açık değil.");
    const all = listProposals(db, matchId);
    const latest = all.at(-1);
    if (!latest || latest.id !== proposalId) throw new SchedulingError("not_latest", "Bu teklif artık geçerli değil; yeni bir teklif gönderilmiş.");
    if (latest.teamId === teamId) throw new SchedulingError("own_proposal", "Kendi takımının teklifini kabul edemezsin; rakip kabul etmeli.");
    db.prepare(
      `UPDATE match_scheduling SET status = 'agreed', time_min = ?, resolved_team_id = ?, resolved_by = ?, resolved_at = ${NOW} WHERE match_id = ? AND status = 'open'`,
    ).run(latest.timeMin, teamId, by, matchId);
    db.exec("COMMIT");
    return latest;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

/** Anlaşma olmadı: verilen saat otomatik yazılır → 'auto'. Açık değilse false. */
export function resolveAuto(db: Database, matchId: number, timeMin: number): boolean {
  const r = db
    .prepare(`UPDATE match_scheduling SET status = 'auto', time_min = ?, resolved_at = ${NOW} WHERE match_id = ? AND status = 'open'`)
    .run(timeMin, matchId);
  return r.changes === 1;
}

/** Süre doldu, teklif yok → 'expired'. */
export function resolveExpired(db: Database, matchId: number): boolean {
  const r = db.prepare(`UPDATE match_scheduling SET status = 'expired', resolved_at = ${NOW} WHERE match_id = ? AND status = 'open'`).run(matchId);
  return r.changes === 1;
}

/**
 * Hükmen: kaybeden takım 0, rakip forfeitScore; maç 'forfeit'. HER hükmen kaybedenin devre hakkından düşer (kullanıcı kararı
 * 2026-10-05: Hükmen Ver, cevapsızlık, rakip gelmedi). `usedBy` kaptanın kendi verdiği hükmende kaptan; null ise bot kararı
 * (cevapsızlık / rakip gelmedi) ve hak satırına "system" yazılır. Maç açık/oynanmamış değilse false.
 */
export function resolveForfeit(db: Database, matchId: number, loserTeamId: number, usedBy: string | null, forfeitScore: number): boolean {
  db.exec("BEGIN");
  try {
    const m = db.prepare("SELECT league_id, half, home_team_id, away_team_id FROM matches WHERE id = ? AND status = 'scheduled'").get(matchId) as
      | { league_id: number; half: 1 | 2; home_team_id: number; away_team_id: number }
      | undefined;
    if (!m || (m.home_team_id !== loserTeamId && m.away_team_id !== loserTeamId)) {
      db.exec("ROLLBACK");
      return false;
    }
    const r = db
      .prepare(
        `UPDATE match_scheduling SET status = 'forfeit', resolved_team_id = ?, resolved_by = ?, resolved_at = ${NOW} WHERE match_id = ? AND status = 'open'`,
      )
      .run(loserTeamId, usedBy, matchId);
    if (r.changes !== 1) {
      db.exec("ROLLBACK");
      return false;
    }
    const home = m.home_team_id === loserTeamId ? 0 : forfeitScore;
    const away = m.away_team_id === loserTeamId ? 0 : forfeitScore;
    db.prepare("UPDATE matches SET status = 'forfeit', home_score = ?, away_score = ? WHERE id = ?").run(home, away, matchId);
    db.prepare("INSERT INTO team_rights_used (league_id, team_id, match_id, half, kind, used_by) VALUES (?, ?, ?, ?, 'hukmen', ?)").run(
      m.league_id, loserTeamId, matchId, m.half, usedBy ?? "system",
    );
    db.exec("COMMIT");
    return true;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

/**
 * Erteleme: maç sıradaki haftaya kayar (play_round + 1), durum 'postponed', takımın erteleme hakkı düşer.
 * Daha önce ertelenmiş maç (play_round > round ya da telafi günüyle geri alınmış) tekrar ertelenemez; açık değilse false.
 */
export function resolvePostpone(db: Database, matchId: number, teamId: number, usedBy: string): boolean {
  db.exec("BEGIN");
  try {
    const m = db
      .prepare(`SELECT league_id, half, round, COALESCE(play_round, round) AS play_round, home_team_id, away_team_id FROM matches WHERE id = ? AND status = 'scheduled' AND ${NEVER_POSTPONED("matches.id")}`)
      .get(matchId) as { league_id: number; half: 1 | 2; round: number; play_round: number; home_team_id: number; away_team_id: number } | undefined;
    if (!m || m.play_round > m.round || (m.home_team_id !== teamId && m.away_team_id !== teamId)) {
      db.exec("ROLLBACK");
      return false;
    }
    const r = db
      .prepare(`UPDATE match_scheduling SET status = 'postponed', resolved_team_id = ?, resolved_by = ?, resolved_at = ${NOW} WHERE match_id = ? AND status = 'open'`)
      .run(teamId, usedBy, matchId);
    if (r.changes !== 1) {
      db.exec("ROLLBACK");
      return false;
    }
    db.prepare("UPDATE matches SET play_round = ? WHERE id = ?").run(m.play_round + 1, matchId);
    db.prepare("INSERT INTO team_rights_used (league_id, team_id, match_id, half, kind, used_by) VALUES (?, ?, ?, ?, 'ertele', ?)").run(
      m.league_id, teamId, matchId, m.half, usedBy,
    );
    db.exec("COMMIT");
    return true;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

export function setSchedulingMessage(db: Database, matchId: number, channelId: string, messageId: string): void {
  db.prepare("UPDATE match_scheduling SET message_channel_id = ?, message_id = ? WHERE match_id = ?").run(channelId, messageId, matchId);
}

export function setSchedulingThread(db: Database, matchId: number, threadId: string): void {
  db.prepare("UPDATE match_scheduling SET thread_id = ? WHERE match_id = ?").run(threadId, matchId);
}

export function setForfeitResultMessage(db: Database, matchId: number, messageId: string | null): void {
  db.prepare("UPDATE match_scheduling SET result_message_id = ? WHERE match_id = ?").run(messageId, matchId);
}

/** Erteleme talebi rakibe sorulur (yalnızca açık maç, bekleyen talep yokken). Hak, sonuç ne olursa olsun talebi açandan düşer. */
export function requestPostpone(db: Database, matchId: number, teamId: number, by: string, now: Date): boolean {
  const r = db
    .prepare(
      `UPDATE match_scheduling SET postpone_requested_by = ?, postpone_requested_at = ?, postpone_requested_user = ?
       WHERE match_id = ? AND status = 'open' AND postpone_requested_by IS NULL AND ${NEVER_POSTPONED("match_scheduling.match_id")}`,
    )
    .run(teamId, now.toISOString(), by, matchId);
  return r.changes === 1;
}

export function clearPostponeRequest(db: Database, matchId: number): void {
  db.prepare("UPDATE match_scheduling SET postpone_requested_by = NULL, postpone_requested_at = NULL, postpone_requested_user = NULL WHERE match_id = ?").run(matchId);
}

/** Bekleyen erteleme talepleri (süre kontrolü için). */
export function listPendingPostponeRequests(db: Database): MatchScheduling[] {
  const rows = db.prepare(`SELECT ${COLUMNS} FROM match_scheduling WHERE status = 'open' AND postpone_requested_by IS NOT NULL ORDER BY match_id`).all() as unknown as Row[];
  return rows.map(toScheduling);
}

/**
 * Karşılıklı erteleme (rakip kabul etti): maç sıradaki haftaya kayar; hak talebi AÇAN takımdan düşer. Ertelenmiş maç tekrar ertelenemez.
 */
export function resolveMutualPostpone(db: Database, matchId: number, acceptedBy: string): boolean {
  db.exec("BEGIN");
  try {
    const m = db
      .prepare(`SELECT league_id, half, round, COALESCE(play_round, round) AS play_round FROM matches WHERE id = ? AND status = 'scheduled' AND ${NEVER_POSTPONED("matches.id")}`)
      .get(matchId) as { league_id: number; half: 1 | 2; round: number; play_round: number } | undefined;
    if (!m || m.play_round > m.round) {
      db.exec("ROLLBACK");
      return false;
    }
    const req = db
      .prepare("SELECT postpone_requested_by AS team_id, postpone_requested_user AS user_id FROM match_scheduling WHERE match_id = ? AND status = 'open' AND postpone_requested_by IS NOT NULL")
      .get(matchId) as { team_id: number; user_id: string | null } | undefined;
    if (!req) {
      db.exec("ROLLBACK");
      return false;
    }
    const r = db
      .prepare(
        `UPDATE match_scheduling SET status = 'postponed', resolved_team_id = postpone_requested_by, resolved_by = ?, resolved_at = ${NOW}
         WHERE match_id = ? AND status = 'open' AND postpone_requested_by IS NOT NULL`,
      )
      .run(acceptedBy, matchId);
    if (r.changes !== 1) {
      db.exec("ROLLBACK");
      return false;
    }
    db.prepare("UPDATE matches SET play_round = ? WHERE id = ?").run(m.play_round + 1, matchId);
    // Hak, rakip kabul etse de talebi AÇAN takımdan düşer (kullanıcı kararı 2026-09-26).
    db.prepare("INSERT INTO team_rights_used (league_id, team_id, match_id, half, kind, used_by) VALUES (?, ?, ?, ?, 'ertele', ?)").run(
      m.league_id, req.team_id, matchId, m.half, req.user_id ?? acceptedBy,
    );
    db.exec("COMMIT");
    return true;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

/**
 * Yetkili: hükmeni geri al. Maç yeniden oynanmamış (skorsuz); saat ayarlaması haftası hâlâ açıksa 'open', değilse 'expired';
 * hükmenin düşürdüğü hak iade edilir. Hükmenle bitmemiş maçta false.
 */
export function undoForfeit(db: Database, matchId: number, weekStillOpen: boolean): boolean {
  db.exec("BEGIN");
  try {
    const m = db.prepare("UPDATE matches SET status = 'scheduled', home_score = NULL, away_score = NULL WHERE id = ? AND status = 'forfeit'").run(matchId);
    if (m.changes !== 1) {
      db.exec("ROLLBACK");
      return false;
    }
    db.prepare(
      `UPDATE match_scheduling SET status = ?, resolved_team_id = NULL, resolved_by = NULL, resolved_at = NULL, result_message_id = NULL, staff_set = 0
       WHERE match_id = ? AND status = 'forfeit'`,
    ).run(weekStillOpen ? "open" : "expired", matchId);
    db.prepare("DELETE FROM team_rights_used WHERE match_id = ? AND kind = 'hukmen'").run(matchId);
    db.exec("COMMIT");
    return true;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

/** Yetkili: ertelemeyi geri al (maç henüz sıradaki haftaya geçmemişken): play_round geri, hak iade, saat ayarlaması yeniden açık. */
export function undoPostpone(db: Database, matchId: number, weekStillOpen: boolean): boolean {
  db.exec("BEGIN");
  try {
    const m = db.prepare("UPDATE matches SET play_round = NULL WHERE id = ? AND status = 'scheduled' AND play_round IS NOT NULL AND play_round = round + 1").run(matchId);
    if (m.changes !== 1) {
      db.exec("ROLLBACK");
      return false;
    }
    db.prepare(
      `UPDATE match_scheduling SET status = ?, resolved_team_id = NULL, resolved_by = NULL, resolved_at = NULL WHERE match_id = ? AND status = 'postponed'`,
    ).run(weekStillOpen ? "open" : "expired", matchId);
    db.prepare("DELETE FROM team_rights_used WHERE match_id = ? AND kind = 'ertele'").run(matchId);
    db.exec("COMMIT");
    return true;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

/** Maç daha önce ertelendi mi (erteleme kaydı var mı)? Telafi günü kendi haftasına geri aldığı maç da ertelenmiş sayılır. */
export function wasPostponed(db: Database, matchId: number): boolean {
  return db.prepare("SELECT 1 FROM team_rights_used WHERE match_id = ? AND kind = 'ertele'").get(matchId) !== undefined;
}

/** Takımın devrede kullandığı hak sayısı (hükmen / erteleme). */
export function rightsUsed(db: Database, leagueId: number, teamId: number, half: 1 | 2, kind: RightKind): number {
  const row = db
    .prepare("SELECT COUNT(*) AS n FROM team_rights_used WHERE league_id = ? AND team_id = ? AND half = ? AND kind = ?")
    .get(leagueId, teamId, half, kind) as { n: number };
  return row.n;
}
