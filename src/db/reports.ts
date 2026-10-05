// Maç sonucu bildirimleri: skor, kanıt dosyaları, takım istatistikleri, onay ve süre sonu (0-0) işlemleri.
// Tüm çağrılar senkron; maç başına tek bildirim UNIQUE ile garanti.

import type { Database } from "./index.ts";

export type ReportStatus = "pending" | "approved";
export type MediaKind = "half1" | "half2" | "video";
export type OpponentConfirm = "confirmed" | "disputed";
export type Interruption = "none" | "replayed" | "unfinished";

export interface MatchReport {
  readonly id: number;
  readonly matchId: number;
  readonly leagueId: number;
  readonly round: number;
  readonly homeTeamId: number;
  readonly awayTeamId: number;
  readonly homeScore: number;
  readonly awayScore: number;
  readonly reportedBy: string;
  readonly reporterTeamId: number;
  readonly status: ReportStatus;
  readonly reviewMessageId: string | null;
  /** Sonuç kanalındaki mesaj (onaydan sonra); yeniden onayda düzenlenir */
  readonly resultMessageId: string | null;
  /** Rakip kaptanın skor teyidi */
  readonly opponentConfirm: OpponentConfirm | null;
  readonly confirmedBy: string | null;
  readonly disputedHomeScore: number | null;
  readonly disputedAwayScore: number | null;
  /** Kopma durumu */
  readonly interruption: Interruption;
  readonly decidedBy: string | null;
  readonly decidedAt: string | null;
  readonly createdAt: string;
}

export interface ReportTeamState {
  readonly teamId: number;
  readonly submittedBy: string | null;
  readonly submittedAt: string | null;
}

export interface StatRow {
  readonly teamId: number;
  readonly playerId: number;
  readonly goals: number;
  readonly assists: number;
  readonly cleanSheets: number;
  /** players tablosundan */
  readonly gameName: string;
  readonly gameId: string;
}

export interface MediaRow {
  readonly id: number;
  readonly kind: MediaKind;
  readonly path: string;
  readonly uploadedBy: string;
}

interface Row {
  id: number;
  match_id: number;
  league_id: number;
  round: number;
  home_team_id: number;
  away_team_id: number;
  home_score: number;
  away_score: number;
  reported_by: string;
  reporter_team_id: number;
  status: ReportStatus;
  review_message_id: string | null;
  result_message_id: string | null;
  opponent_confirm: OpponentConfirm | null;
  confirmed_by: string | null;
  disputed_home_score: number | null;
  disputed_away_score: number | null;
  interruption: Interruption;
  decided_by: string | null;
  decided_at: string | null;
  created_at: string;
}

const COLUMNS =
  "id, match_id, league_id, round, home_team_id, away_team_id, home_score, away_score, reported_by, reporter_team_id, status, review_message_id, result_message_id, opponent_confirm, confirmed_by, disputed_home_score, disputed_away_score, interruption, decided_by, decided_at, created_at";

function toReport(r: Row): MatchReport {
  return {
    id: r.id,
    matchId: r.match_id,
    leagueId: r.league_id,
    round: r.round,
    homeTeamId: r.home_team_id,
    awayTeamId: r.away_team_id,
    homeScore: r.home_score,
    awayScore: r.away_score,
    reportedBy: r.reported_by,
    reporterTeamId: r.reporter_team_id,
    status: r.status,
    reviewMessageId: r.review_message_id,
    resultMessageId: r.result_message_id,
    opponentConfirm: r.opponent_confirm,
    confirmedBy: r.confirmed_by,
    disputedHomeScore: r.disputed_home_score,
    disputedAwayScore: r.disputed_away_score,
    interruption: r.interruption,
    decidedBy: r.decided_by,
    decidedAt: r.decided_at,
    createdAt: r.created_at,
  };
}

export class ReportExistsError extends Error {
  override readonly name = "ReportExistsError";
}

/** Bildirim yazılırken maç artık oynanmamış değil: bu arada hükmenle ya da süre sonu 0-0 ile sonuçlandı. */
export class MatchClosedError extends Error {
  override readonly name = "MatchClosedError";
}

export function findReportById(db: Database, id: number): MatchReport | null {
  const row = db.prepare(`SELECT ${COLUMNS} FROM match_reports WHERE id = ?`).get(id) as Row | undefined;
  return row ? toReport(row) : null;
}

export function findReportByMatch(db: Database, matchId: number): MatchReport | null {
  const row = db.prepare(`SELECT ${COLUMNS} FROM match_reports WHERE match_id = ?`).get(matchId) as Row | undefined;
  return row ? toReport(row) : null;
}

export interface NewReport {
  readonly matchId: number;
  readonly leagueId: number;
  readonly round: number;
  readonly homeTeamId: number;
  readonly awayTeamId: number;
  readonly homeScore: number;
  readonly awayScore: number;
  readonly reportedBy: string;
  readonly reporterTeamId: number;
  readonly media: ReadonlyArray<{ kind: MediaKind; path: string }>;
  readonly interruption?: Interruption;
}

/**
 * Bildirimi ve kanıt dosyalarını tek işlemde yazar; maç için bildirim varsa ReportExistsError, maç bu arada sonuçlandıysa
 * (hükmen / süre sonu 0-0) MatchClosedError.
 */
export function createReport(db: Database, input: NewReport): MatchReport {
  db.exec("BEGIN");
  try {
    // Form gönderilip ekran görüntüleri inerken maç sonuçlanmış olabilir (02:00'de 0-0, hükmen): bildirim artık yazılmaz.
    const match = db.prepare("SELECT status FROM matches WHERE id = ?").get(input.matchId) as { status: string } | undefined;
    if (match?.status !== "scheduled") throw new MatchClosedError("Bu maç bu arada sonuçlandı; sonuç bildirilemez.");
    const result = db
      .prepare(
        `INSERT INTO match_reports (match_id, league_id, round, home_team_id, away_team_id, home_score, away_score, reported_by, reporter_team_id, status, interruption)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
      )
      .run(input.matchId, input.leagueId, input.round, input.homeTeamId, input.awayTeamId, input.homeScore, input.awayScore, input.reportedBy, input.reporterTeamId, input.interruption ?? "none");
    const id = Number(result.lastInsertRowid);
    const teamRow = db.prepare("INSERT INTO match_report_teams (report_id, team_id) VALUES (?, ?)");
    teamRow.run(id, input.homeTeamId);
    teamRow.run(id, input.awayTeamId);
    const media = db.prepare("INSERT INTO match_media (report_id, kind, path, uploaded_by) VALUES (?, ?, ?, ?)");
    for (const m of input.media) media.run(id, m.kind, m.path, input.reportedBy);
    db.exec("COMMIT");
    return findReportById(db, id)!;
  } catch (err) {
    db.exec("ROLLBACK");
    if ((err as Error).message.includes("UNIQUE constraint failed") && (err as Error).message.includes("match_reports.match_id")) {
      throw new ReportExistsError("Bu maç için sonuç zaten bildirilmiş.");
    }
    throw err;
  }
}

/** Rakip kaptanın teyidi: onaylıyor ya da kendi skorunu bildiriyor (yalnızca bekleyen bildirim). */
export function setOpponentConfirm(db: Database, id: number, by: string, confirm: OpponentConfirm, disputedScore: readonly [number, number] | null): boolean {
  const r = db
    .prepare(
      `UPDATE match_reports SET opponent_confirm = ?, confirmed_by = ?, disputed_home_score = ?, disputed_away_score = ?,
         updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ? AND status = 'pending'`,
    )
    .run(confirm, by, disputedScore?.[0] ?? null, disputedScore?.[1] ?? null, id);
  return r.changes === 1;
}

/**
 * Yetkili "tekrar oynatılsın" kararı (kopma): bekleyen bildirim silinir, maç verilen haftaya (sıradaki paylaşılacak hafta)
 * kayar (erteleme hakkı düşmez). Yeni oynanacak haftayı döner; bildirim bekleyen değilse ya da maç oynanmış sayılıyorsa null.
 */
export function rescheduleForReplay(db: Database, reportId: number, playRound: number): number | null {
  const report = findReportById(db, reportId);
  if (!report || report.status !== "pending") return null;
  db.exec("BEGIN");
  try {
    const m = db.prepare("SELECT 1 FROM matches WHERE id = ? AND status = 'scheduled'").get(report.matchId);
    if (!m) {
      db.exec("ROLLBACK");
      return null;
    }
    db.prepare("DELETE FROM match_reports WHERE id = ?").run(reportId);
    db.prepare("UPDATE matches SET play_round = ? WHERE id = ?").run(playRound, report.matchId);
    db.exec("COMMIT");
    return playRound;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

export function setResultMessageId(db: Database, id: number, messageId: string): void {
  db.prepare("UPDATE match_reports SET result_message_id = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?").run(messageId, id);
}

/**
 * Onayı geri alır (yetkili): bildirim yeniden 'pending', maç yeniden 'scheduled' (skorsuz) — puan tablosundan düşer.
 * Yalnızca onaylı bildirim ve 'played' maç için; hükmen/başka yoldan biten maçta false. Tek işlem.
 */
export function revokeApproval(db: Database, id: number): boolean {
  const report = findReportById(db, id);
  if (!report || report.status !== "approved") return false;
  db.exec("BEGIN");
  try {
    const m = db
      .prepare("UPDATE matches SET status = 'scheduled', home_score = NULL, away_score = NULL WHERE id = ? AND status = 'played'")
      .run(report.matchId);
    if (m.changes !== 1) {
      db.exec("ROLLBACK");
      return false;
    }
    const r = db
      .prepare(
        `UPDATE match_reports SET status = 'pending', decided_by = NULL, decided_at = NULL, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ? AND status = 'approved'`,
      )
      .run(id);
    if (r.changes !== 1) {
      db.exec("ROLLBACK");
      return false;
    }
    db.exec("COMMIT");
    return true;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

export function setReviewMessageId(db: Database, id: number, messageId: string): void {
  db.prepare("UPDATE match_reports SET review_message_id = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?").run(messageId, id);
}

/**
 * Yetkili skoru düzeltir (yalnızca bekleyen bildirim). Skor değiştiyse rakip teyidi eski skora aitti: sıfırlanır, kart yeniden
 * "teyit bekleniyor" der ve rakip kaptan yeni skoru teyit edebilir.
 */
export function updateReportScore(db: Database, id: number, homeScore: number, awayScore: number): boolean {
  const report = findReportById(db, id);
  if (!report || report.status !== "pending") return false;
  const changed = report.homeScore !== homeScore || report.awayScore !== awayScore;
  const resetConfirm = changed ? ", opponent_confirm = NULL, confirmed_by = NULL, disputed_home_score = NULL, disputed_away_score = NULL" : "";
  const r = db
    .prepare(`UPDATE match_reports SET home_score = ?, away_score = ?${resetConfirm}, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ? AND status = 'pending'`)
    .run(homeScore, awayScore, id);
  return r.changes === 1;
}

export function listReportTeams(db: Database, reportId: number): ReportTeamState[] {
  const rows = db
    .prepare("SELECT team_id, submitted_by, submitted_at FROM match_report_teams WHERE report_id = ? ORDER BY rowid")
    .all(reportId) as Array<{ team_id: number; submitted_by: string | null; submitted_at: string | null }>;
  return rows.map((r) => ({ teamId: r.team_id, submittedBy: r.submitted_by, submittedAt: r.submitted_at }));
}

export function markStatsSubmitted(db: Database, reportId: number, teamId: number, by: string): boolean {
  const r = db
    .prepare(
      `UPDATE match_report_teams SET submitted_by = ?, submitted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE report_id = ? AND team_id = ? AND submitted_at IS NULL`,
    )
    .run(by, reportId, teamId);
  return r.changes === 1;
}

/** Oyuncu satırını yazar/üzerine yazar; üçü de sıfırsa satır silinir (yanlış eklemeyi geri almanın yolu). */
export function upsertStat(db: Database, reportId: number, teamId: number, playerId: number, goals: number, assists: number, cleanSheets: number): void {
  if (goals === 0 && assists === 0 && cleanSheets === 0) {
    db.prepare("DELETE FROM match_stats WHERE report_id = ? AND player_id = ?").run(reportId, playerId);
    return;
  }
  db.prepare(
    `INSERT INTO match_stats (report_id, team_id, player_id, goals, assists, clean_sheets) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (report_id, player_id) DO UPDATE SET team_id = excluded.team_id, goals = excluded.goals,
       assists = excluded.assists, clean_sheets = excluded.clean_sheets`,
  ).run(reportId, teamId, playerId, goals, assists, cleanSheets);
}

export function listStats(db: Database, reportId: number, teamId?: number): StatRow[] {
  const sql = `SELECT s.team_id, s.player_id, s.goals, s.assists, s.clean_sheets, p.game_name, p.game_id
               FROM match_stats s JOIN players p ON p.id = s.player_id
               WHERE s.report_id = ?${teamId === undefined ? "" : " AND s.team_id = ?"}
               ORDER BY s.goals DESC, s.assists DESC, p.game_name`;
  const rows = (teamId === undefined ? db.prepare(sql).all(reportId) : db.prepare(sql).all(reportId, teamId)) as Array<{
    team_id: number; player_id: number; goals: number; assists: number; clean_sheets: number; game_name: string; game_id: string;
  }>;
  return rows.map((r) => ({ teamId: r.team_id, playerId: r.player_id, goals: r.goals, assists: r.assists, cleanSheets: r.clean_sheets, gameName: r.game_name, gameId: r.game_id }));
}

/** Takımın girilen toplam golü (KK hesabı ve "skoru aşamaz" kontrolü için). */
export function teamGoalsEntered(db: Database, reportId: number, teamId: number, excludePlayerId?: number): number {
  const row = (
    excludePlayerId === undefined
      ? db.prepare("SELECT COALESCE(SUM(goals), 0) AS g FROM match_stats WHERE report_id = ? AND team_id = ?").get(reportId, teamId)
      : db.prepare("SELECT COALESCE(SUM(goals), 0) AS g FROM match_stats WHERE report_id = ? AND team_id = ? AND player_id != ?").get(reportId, teamId, excludePlayerId)
  ) as { g: number };
  return row.g;
}

export function listMedia(db: Database, reportId: number): MediaRow[] {
  const rows = db
    .prepare("SELECT id, kind, path, uploaded_by FROM match_media WHERE report_id = ? ORDER BY id")
    .all(reportId) as Array<{ id: number; kind: MediaKind; path: string; uploaded_by: string }>;
  return rows.map((r) => ({ id: r.id, kind: r.kind, path: r.path, uploadedBy: r.uploaded_by }));
}

/**
 * Onay: bildirim 'approved', maç 'played' ve skorlar yazılır. Tek işlem; ikinci onay false. Maç bu arada başka yoldan
 * sonuçlandıysa (hükmen, süre sonu 0-0) da false: o sonucun üzerine yazılmaz, bildirim beklemede kalır.
 */
export function approveReport(db: Database, id: number, decidedBy: string): boolean {
  const report = findReportById(db, id);
  if (!report || report.status !== "pending") return false;
  db.exec("BEGIN");
  try {
    const r = db
      .prepare(
        `UPDATE match_reports SET status = 'approved', decided_by = ?, decided_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ? AND status = 'pending'`,
      )
      .run(decidedBy, id);
    if (r.changes !== 1) {
      db.exec("ROLLBACK");
      return false;
    }
    const m = db
      .prepare("UPDATE matches SET status = 'played', home_score = ?, away_score = ?, unreported = 0 WHERE id = ? AND status = 'scheduled'")
      .run(report.homeScore, report.awayScore, report.matchId);
    if (m.changes !== 1) {
      db.exec("ROLLBACK");
      return false;
    }
    db.exec("COMMIT");
    return true;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

/**
 * Süre sonu (bir sonraki hafta paylaşılırken): bu hafta OYNANACAK (ertelenip bu haftaya kayanlar dahil) sonucu bildirilmemiş
 * maçlar 0-0 kapanır ve 'unreported' işaretlenir (puan tablosunda iki takıma da puan yok). Bekleyen bildirimler ve açık
 * "rakip gelmedi" talepleri dokunulmaz (yetkili sonradan karar verir). `matchId` verilirse yalnızca o maç (haftası bitmiş maçın
 * talebi sonradan reddedilince). Değişen maç sayısını döner.
 */
export function applyResultDeadline(db: Database, leagueId: number, playRound: number, matchId: number | null = null): number {
  const r = db
    .prepare(
      `UPDATE matches SET status = 'played', home_score = 0, away_score = 0, unreported = 1
       WHERE league_id = ? AND COALESCE(play_round, round) = ? AND status = 'scheduled' AND (? IS NULL OR id = ?)
         AND id NOT IN (SELECT match_id FROM match_reports WHERE league_id = ?)
         AND id NOT IN (SELECT match_id FROM noshow_claims WHERE status = 'open')`,
    )
    .run(leagueId, playRound, matchId, matchId, leagueId);
  return Number(r.changes);
}

/** Sonradan eklenen kanıt (KK videoları). Eklenen satır sayısını döner. */
export function addMedia(db: Database, reportId: number, uploadedBy: string, items: ReadonlyArray<{ kind: MediaKind; path: string }>): number {
  const insert = db.prepare("INSERT INTO match_media (report_id, kind, path, uploaded_by) VALUES (?, ?, ?, ?)");
  let n = 0;
  for (const m of items) n += Number(insert.run(reportId, m.kind, m.path, uploadedBy).changes);
  return n;
}
