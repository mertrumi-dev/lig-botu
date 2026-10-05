// Resmi itirazlar: onaylı bir sonuca kaptanın kanıtla açtığı itiraz; onay kanalında thread; yetkili reddeder ya da onayı geri alır.

import type { Database } from "./index.ts";

export type DisputeStatus = "open" | "rejected" | "resolved";

export interface Dispute {
  readonly id: number;
  readonly reportId: number;
  readonly matchId: number;
  readonly leagueId: number;
  readonly teamId: number;
  readonly openedBy: string;
  readonly kind: string;
  readonly description: string;
  readonly status: DisputeStatus;
  readonly threadId: string | null;
  readonly decidedBy: string | null;
  readonly decidedAt: string | null;
  readonly decision: string | null;
  readonly createdAt: string;
}

interface Row {
  id: number;
  report_id: number;
  match_id: number;
  league_id: number;
  team_id: number;
  opened_by: string;
  kind: string;
  description: string;
  status: DisputeStatus;
  thread_id: string | null;
  decided_by: string | null;
  decided_at: string | null;
  decision: string | null;
  created_at: string;
}

const COLUMNS = "id, report_id, match_id, league_id, team_id, opened_by, kind, description, status, thread_id, decided_by, decided_at, decision, created_at";

function toDispute(r: Row): Dispute {
  return {
    id: r.id,
    reportId: r.report_id,
    matchId: r.match_id,
    leagueId: r.league_id,
    teamId: r.team_id,
    openedBy: r.opened_by,
    kind: r.kind,
    description: r.description,
    status: r.status,
    threadId: r.thread_id,
    decidedBy: r.decided_by,
    decidedAt: r.decided_at,
    decision: r.decision,
    createdAt: r.created_at,
  };
}

export function findDisputeById(db: Database, id: number): Dispute | null {
  const row = db.prepare(`SELECT ${COLUMNS} FROM disputes WHERE id = ?`).get(id) as Row | undefined;
  return row ? toDispute(row) : null;
}

export function findOpenDisputeByReport(db: Database, reportId: number): Dispute | null {
  const row = db.prepare(`SELECT ${COLUMNS} FROM disputes WHERE report_id = ? AND status = 'open'`).get(reportId) as Row | undefined;
  return row ? toDispute(row) : null;
}

export function listOpenDisputes(db: Database, leagueId: number): Dispute[] {
  const rows = db.prepare(`SELECT ${COLUMNS} FROM disputes WHERE league_id = ? AND status = 'open' ORDER BY id`).all(leagueId) as unknown as Row[];
  return rows.map(toDispute);
}

export interface NewDispute {
  readonly reportId: number;
  readonly matchId: number;
  readonly leagueId: number;
  readonly teamId: number;
  readonly openedBy: string;
  readonly kind: string;
  readonly description: string;
  readonly mediaPaths: readonly string[];
}

export class DisputeExistsError extends Error {
  override readonly name = "DisputeExistsError";
}

/** Bildirim başına aynı anda tek açık itiraz. */
export function createDispute(db: Database, input: NewDispute): Dispute {
  db.exec("BEGIN");
  try {
    if (findOpenDisputeByReport(db, input.reportId)) throw new DisputeExistsError("Bu sonuç için zaten açık bir itiraz var.");
    const r = db
      .prepare("INSERT INTO disputes (report_id, match_id, league_id, team_id, opened_by, kind, description) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(input.reportId, input.matchId, input.leagueId, input.teamId, input.openedBy, input.kind, input.description);
    const id = Number(r.lastInsertRowid);
    const media = db.prepare("INSERT INTO dispute_media (dispute_id, path) VALUES (?, ?)");
    for (const p of input.mediaPaths) media.run(id, p);
    db.exec("COMMIT");
    return findDisputeById(db, id)!;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

export function listDisputeMedia(db: Database, disputeId: number): string[] {
  const rows = db.prepare("SELECT path FROM dispute_media WHERE dispute_id = ? ORDER BY id").all(disputeId) as Array<{ path: string }>;
  return rows.map((r) => r.path);
}

export function setDisputeThread(db: Database, id: number, threadId: string): void {
  db.prepare("UPDATE disputes SET thread_id = ? WHERE id = ?").run(threadId, id);
}

/** Kartı hiçbir kanala gönderilemeyen itirazı siler (karar butonu olmayan itiraz açık kalıp sonucu kilitlemesin); yalnızca açık itiraz. */
export function deleteOpenDispute(db: Database, id: number): boolean {
  return db.prepare("DELETE FROM disputes WHERE id = ? AND status = 'open'").run(id).changes === 1;
}

/** Yetkili kararı (yalnızca açık itiraz); ikinci karar false. */
export function decideDispute(db: Database, id: number, by: string, status: Exclude<DisputeStatus, "open">, decision: string): boolean {
  const r = db
    .prepare(`UPDATE disputes SET status = ?, decided_by = ?, decided_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), decision = ? WHERE id = ? AND status = 'open'`)
    .run(status, by, decision, id);
  return r.changes === 1;
}
