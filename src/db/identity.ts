// İsim/ID değişikliği talepleri: oyuncu sezonda 1 kez talep eder, yetkili onaylar/reddeder. Oyuncu başına tek bekleyen talep (UNIQUE).

import type { Database } from "./index.ts";

export type IdentityRequestStatus = "pending" | "approved" | "rejected";

export interface IdentityRequest {
  readonly id: number;
  readonly playerId: number;
  readonly seasonNumber: number;
  readonly newName: string | null;
  readonly newId: string | null;
  readonly reason: string;
  readonly status: IdentityRequestStatus;
  readonly staffMessageId: string | null;
  readonly decidedBy: string | null;
  readonly decidedAt: string | null;
  readonly createdAt: string;
}

interface Row {
  id: number;
  player_id: number;
  season_number: number;
  new_name: string | null;
  new_id: string | null;
  reason: string;
  status: IdentityRequestStatus;
  staff_message_id: string | null;
  decided_by: string | null;
  decided_at: string | null;
  created_at: string;
}

const COLUMNS = "id, player_id, season_number, new_name, new_id, reason, status, staff_message_id, decided_by, decided_at, created_at";

function toRequest(r: Row): IdentityRequest {
  return {
    id: r.id,
    playerId: r.player_id,
    seasonNumber: r.season_number,
    newName: r.new_name,
    newId: r.new_id,
    reason: r.reason,
    status: r.status,
    staffMessageId: r.staff_message_id,
    decidedBy: r.decided_by,
    decidedAt: r.decided_at,
    createdAt: r.created_at,
  };
}

export class IdentityRequestExistsError extends Error {
  override readonly name = "IdentityRequestExistsError";
}

export function findIdentityRequest(db: Database, id: number): IdentityRequest | null {
  const row = db.prepare(`SELECT ${COLUMNS} FROM identity_requests WHERE id = ?`).get(id) as Row | undefined;
  return row ? toRequest(row) : null;
}

export function findPendingIdentityRequest(db: Database, playerId: number): IdentityRequest | null {
  const row = db.prepare(`SELECT ${COLUMNS} FROM identity_requests WHERE player_id = ? AND status = 'pending'`).get(playerId) as Row | undefined;
  return row ? toRequest(row) : null;
}

export function createIdentityRequest(db: Database, input: { playerId: number; seasonNumber: number; newName: string | null; newId: string | null; reason: string }): IdentityRequest {
  try {
    const r = db
      .prepare("INSERT INTO identity_requests (player_id, season_number, new_name, new_id, reason) VALUES (?, ?, ?, ?, ?)")
      .run(input.playerId, input.seasonNumber, input.newName, input.newId, input.reason);
    return findIdentityRequest(db, Number(r.lastInsertRowid))!;
  } catch (err) {
    if ((err as Error).message.includes("UNIQUE constraint failed")) throw new IdentityRequestExistsError("Zaten bekleyen bir talebin var.");
    throw err;
  }
}

export function setIdentityRequestMessage(db: Database, id: number, messageId: string): void {
  db.prepare("UPDATE identity_requests SET staff_message_id = ? WHERE id = ?").run(messageId, id);
}

/** Karar (bir kez, yalnızca bekleyen talep). */
export function decideIdentityRequest(db: Database, id: number, by: string, status: Exclude<IdentityRequestStatus, "pending">): boolean {
  const r = db
    .prepare(`UPDATE identity_requests SET status = ?, decided_by = ?, decided_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ? AND status = 'pending'`)
    .run(status, by, id);
  return r.changes === 1;
}

/** Sahiplenilen ama uygulanamayan karar geri alınır: talep yeniden bekler, karttaki butonlar çalışmaya devam eder. */
export function reopenIdentityRequest(db: Database, id: number): void {
  db.prepare("UPDATE identity_requests SET status = 'pending', decided_by = NULL, decided_at = NULL WHERE id = ?").run(id);
}

/** Yetkili kanalına ulaşamayan talep silinir; açık kalsa oyuncu bir daha talep açamazdı. */
export function deletePendingIdentityRequest(db: Database, id: number): void {
  db.prepare("DELETE FROM identity_requests WHERE id = ? AND status = 'pending'").run(id);
}
