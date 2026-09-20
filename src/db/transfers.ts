// Transfer sistemi deposu (kullanıcı spec'i 2026-09-20): lig kartından açılan transfer dönemi; kaptan serbest (takımsız) oyuncuyu
// transfer eder → yetkili onaylar/reddeder (onayda kadroya girer); kaptan oyuncusunu feshler, oyuncu kendini feshler (kadrodan çıkar).
// Yetkili zorunlu transfer/fesih sezon içinde de yapar. Kurallar burada veritabanıyla garanti edilir:
//   - bir oyuncu için aynı anda tek bekleyen transfer (UNIQUE partial index),
//   - onayda oyuncu hâlâ takımsız ve kadro dolu değil (tek işlem),
//   - fesih yalnızca 'player' rolündeki üye (kaptanlar yetkili kadro düzenlemesiyle değişir).

import type { Database } from "./index.ts";
import { findActiveByPlayer, getRoster } from "./teams.ts";
import { TEAM_SIZE_MAX } from "../takim/validation.ts";

export type TransferKind = "transfer" | "forced";
export type TransferStatus = "pending" | "approved" | "rejected" | "cancelled";
export type ReleaseKind = "captain" | "self" | "forced";

export interface Transfer {
  readonly id: number;
  /** Talebin/kaydın ligi; takım ligde değilse (zorunlu işlem) null */
  readonly leagueId: number | null;
  readonly seasonId: number;
  readonly teamId: number;
  readonly playerId: number;
  readonly kind: TransferKind;
  readonly status: TransferStatus;
  readonly requestedBy: string;
  readonly decidedBy: string | null;
  readonly decidedAt: string | null;
  readonly messageId: string | null;
  readonly createdAt: string;
}

export interface Release {
  readonly id: number;
  readonly leagueId: number | null;
  readonly seasonId: number;
  readonly teamId: number;
  readonly playerId: number;
  readonly kind: ReleaseKind;
  readonly releasedBy: string;
  readonly reason: string | null;
  readonly messageId: string | null;
  readonly createdAt: string;
}

interface TransferRow {
  id: number; league_id: number | null; season_id: number; team_id: number; player_id: number; kind: TransferKind; status: TransferStatus;
  requested_by: string; decided_by: string | null; decided_at: string | null; message_id: string | null; created_at: string;
}
interface ReleaseRow {
  id: number; league_id: number | null; season_id: number; team_id: number; player_id: number; kind: ReleaseKind;
  released_by: string; reason: string | null; message_id: string | null; created_at: string;
}

const T_COLUMNS = "id, league_id, season_id, team_id, player_id, kind, status, requested_by, decided_by, decided_at, message_id, created_at";
const R_COLUMNS = "id, league_id, season_id, team_id, player_id, kind, released_by, reason, message_id, created_at";
const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

function toTransfer(r: TransferRow): Transfer {
  return {
    id: r.id, leagueId: r.league_id, seasonId: r.season_id, teamId: r.team_id, playerId: r.player_id, kind: r.kind, status: r.status,
    requestedBy: r.requested_by, decidedBy: r.decided_by, decidedAt: r.decided_at, messageId: r.message_id, createdAt: r.created_at,
  };
}
function toRelease(r: ReleaseRow): Release {
  return {
    id: r.id, leagueId: r.league_id, seasonId: r.season_id, teamId: r.team_id, playerId: r.player_id, kind: r.kind,
    releasedBy: r.released_by, reason: r.reason, messageId: r.message_id, createdAt: r.created_at,
  };
}

export class TransferError extends Error {
  override readonly name = "TransferError";
  readonly code: "pending_exists" | "has_team" | "roster_full" | "not_player" | "not_member";
  constructor(code: TransferError["code"], message: string) {
    super(message);
    this.code = code;
  }
}

export function findTransferById(db: Database, id: number): Transfer | null {
  const row = db.prepare(`SELECT ${T_COLUMNS} FROM transfers WHERE id = ?`).get(id) as TransferRow | undefined;
  return row ? toTransfer(row) : null;
}

export function listPendingTransfers(db: Database, leagueId: number): Transfer[] {
  const rows = db.prepare(`SELECT ${T_COLUMNS} FROM transfers WHERE league_id = ? AND status = 'pending' ORDER BY id`).all(leagueId) as unknown as TransferRow[];
  return rows.map(toTransfer);
}

export function findPendingTransferByPlayer(db: Database, playerId: number): Transfer | null {
  const row = db.prepare(`SELECT ${T_COLUMNS} FROM transfers WHERE player_id = ? AND status = 'pending'`).get(playerId) as TransferRow | undefined;
  return row ? toTransfer(row) : null;
}

/** Takımın bu sezon bekleyen transfer sayısı (kadro dolu mu hesabı için). */
export function countPendingForTeam(db: Database, teamId: number): number {
  return (db.prepare("SELECT COUNT(*) AS n FROM transfers WHERE team_id = ? AND status = 'pending'").get(teamId) as { n: number }).n;
}

/** Oyuncu bu sezon takımsız mı (bekleyen/onaylı bir takımda değil)? */
export function isFreeAgent(db: Database, seasonId: number, playerId: number): boolean {
  return findActiveByPlayer(db, seasonId, playerId) === null;
}

/**
 * Kaptan transfer talebi: oyuncu takımsız olmalı, aynı anda tek bekleyen talep, kadro (mevcut + bekleyen) dolu olmamalı.
 * Kadroya GİRMEZ; yetkili onayında girer (applyTransferApproval).
 */
export function createTransfer(db: Database, input: { leagueId: number; seasonId: number; teamId: number; playerId: number; requestedBy: string }): Transfer {
  if (!isFreeAgent(db, input.seasonId, input.playerId)) throw new TransferError("has_team", "Oyuncunun bu sezon bir takımı var; önce feshedilmeli.");
  if (getRoster(db, input.teamId).length + countPendingForTeam(db, input.teamId) >= TEAM_SIZE_MAX) {
    throw new TransferError("roster_full", `Kadro dolu: en fazla ${TEAM_SIZE_MAX} kişi (bekleyen transferler dahil).`);
  }
  try {
    const r = db
      .prepare(`INSERT INTO transfers (league_id, season_id, team_id, player_id, kind, status, requested_by) VALUES (?, ?, ?, ?, 'transfer', 'pending', ?)`)
      .run(input.leagueId, input.seasonId, input.teamId, input.playerId, input.requestedBy);
    return findTransferById(db, Number(r.lastInsertRowid))!;
  } catch (err) {
    if ((err as Error).message.includes("UNIQUE constraint failed: transfers.player_id")) throw new TransferError("pending_exists", "Bu oyuncu için zaten bekleyen bir transfer var.");
    throw err;
  }
}

export function setTransferMessageId(db: Database, id: number, messageId: string): void {
  db.prepare("UPDATE transfers SET message_id = ? WHERE id = ?").run(messageId, id);
}

/** Reddet / iptal: yalnızca bekleyen talep. */
export function closeTransfer(db: Database, id: number, status: "rejected" | "cancelled", by: string): boolean {
  const r = db.prepare(`UPDATE transfers SET status = ?, decided_by = ?, decided_at = ${NOW} WHERE id = ? AND status = 'pending'`).run(status, by, id);
  return r.changes > 0;
}

/** Onay: tek işlemde oyuncu hâlâ takımsız ve kadroda yer var → kadroya 'player' olarak girer. Hata kodu döner. */
export function applyTransferApproval(db: Database, id: number, by: string): { ok: true; transfer: Transfer } | { ok: false; code: "not_pending" | "has_team" | "roster_full" } {
  db.exec("BEGIN");
  try {
    const t = findTransferById(db, id);
    if (!t || t.status !== "pending") {
      db.exec("ROLLBACK");
      return { ok: false, code: "not_pending" };
    }
    if (!isFreeAgent(db, t.seasonId, t.playerId)) {
      db.exec("ROLLBACK");
      return { ok: false, code: "has_team" };
    }
    if (getRoster(db, t.teamId).length >= TEAM_SIZE_MAX) {
      db.exec("ROLLBACK");
      return { ok: false, code: "roster_full" };
    }
    db.prepare("INSERT INTO team_members (team_application_id, season_id, player_id, role) VALUES (?, ?, ?, 'player')").run(t.teamId, t.seasonId, t.playerId);
    db.prepare(`UPDATE transfers SET status = 'approved', decided_by = ?, decided_at = ${NOW} WHERE id = ?`).run(by, id);
    db.exec("COMMIT");
    return { ok: true, transfer: findTransferById(db, id)! };
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

export interface ReleaseInput {
  readonly leagueId: number | null;
  readonly seasonId: number;
  readonly teamId: number;
  readonly playerId: number;
  readonly kind: ReleaseKind;
  readonly releasedBy: string;
  readonly reason?: string | null;
}

/** Fesih: üye takımda 'player' rolündeyse kadrodan çıkar, fesih kaydı yazılır. Kaptan feshedilemez (TransferError not_player). */
export function releaseMember(db: Database, input: ReleaseInput): Release {
  db.exec("BEGIN");
  try {
    const row = db.prepare("SELECT role FROM team_members WHERE team_application_id = ? AND player_id = ?").get(input.teamId, input.playerId) as { role: string } | undefined;
    if (!row) throw new TransferError("not_member", "Oyuncu bu takımın kadrosunda değil.");
    if (row.role !== "player") throw new TransferError("not_player", "Kaptanlar feshedilemez; kaptanlık önce yetkili kadro düzenlemesiyle devredilmeli.");
    db.prepare("DELETE FROM team_members WHERE team_application_id = ? AND player_id = ?").run(input.teamId, input.playerId);
    const r = db
      .prepare("INSERT INTO releases (league_id, season_id, team_id, player_id, kind, released_by, reason) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(input.leagueId, input.seasonId, input.teamId, input.playerId, input.kind, input.releasedBy, input.reason ?? null);
    db.exec("COMMIT");
    const rel = db.prepare(`SELECT ${R_COLUMNS} FROM releases WHERE id = ?`).get(Number(r.lastInsertRowid)) as unknown as ReleaseRow;
    return toRelease(rel);
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

export function setReleaseMessageId(db: Database, id: number, messageId: string): void {
  db.prepare("UPDATE releases SET message_id = ? WHERE id = ?").run(messageId, id);
}

/**
 * Zorunlu transfer (yetkili, sezon içinde de): oyuncunun takımı varsa önce oradan zorunlu fesih (yalnızca 'player'), sonra hedef
 * kadroya girer; kayıt 'forced' + 'approved'. Bekleyen transfer talebi varsa iptal edilir. Hedef kadro dolu → TransferError.
 */
export function applyForcedTransfer(
  db: Database,
  input: { targetLeagueId: number | null; sourceLeagueId: number | null; seasonId: number; teamId: number; playerId: number; by: string; reason?: string | null },
): { release: Release | null; transfer: Transfer } {
  db.exec("BEGIN");
  try {
    let release: Release | null = null;
    const current = findActiveByPlayer(db, input.seasonId, input.playerId);
    if (current) {
      if (current.application.id === input.teamId) throw new TransferError("has_team", "Oyuncu zaten bu takımda.");
      if (current.role !== "player") throw new TransferError("not_player", "Kaptanlar zorunlu transfer edilemez; önce kaptanlık devredilmeli.");
      db.prepare("DELETE FROM team_members WHERE team_application_id = ? AND player_id = ?").run(current.application.id, input.playerId);
      const r = db
        .prepare("INSERT INTO releases (league_id, season_id, team_id, player_id, kind, released_by, reason) VALUES (?, ?, ?, ?, 'forced', ?, ?)")
        .run(input.sourceLeagueId, input.seasonId, current.application.id, input.playerId, input.by, input.reason ?? null);
      release = toRelease(db.prepare(`SELECT ${R_COLUMNS} FROM releases WHERE id = ?`).get(Number(r.lastInsertRowid)) as unknown as ReleaseRow);
    }
    if (getRoster(db, input.teamId).length >= TEAM_SIZE_MAX) throw new TransferError("roster_full", `Hedef kadro dolu (en fazla ${TEAM_SIZE_MAX} kişi).`);
    db.prepare(`UPDATE transfers SET status = 'cancelled', decided_by = ?, decided_at = ${NOW} WHERE player_id = ? AND status = 'pending'`).run(input.by, input.playerId);
    db.prepare("INSERT INTO team_members (team_application_id, season_id, player_id, role) VALUES (?, ?, ?, 'player')").run(input.teamId, input.seasonId, input.playerId);
    const t = db
      .prepare(`INSERT INTO transfers (league_id, season_id, team_id, player_id, kind, status, requested_by, decided_by, decided_at) VALUES (?, ?, ?, ?, 'forced', 'approved', ?, ?, ${NOW})`)
      .run(input.targetLeagueId, input.seasonId, input.teamId, input.playerId, input.by, input.by);
    db.exec("COMMIT");
    return { release, transfer: findTransferById(db, Number(t.lastInsertRowid))! };
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}
