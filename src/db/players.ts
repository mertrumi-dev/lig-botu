// Oyuncu kayıtları deposu. Tüm sorgular senkron; tekillik veritabanı indeksleriyle garanti edilir.

import type { Position } from "../kayit/positions.ts";
import type { Database } from "./index.ts";

export type PlayerStatus = "pending" | "approved" | "rejected";

export interface Player {
  readonly id: number;
  readonly guildId: string;
  readonly discordUserId: string;
  readonly gameName: string;
  readonly gameId: string;
  readonly avatarPath: string;
  /** Mevki (gk/def/os/fw); eski kayıtlarda null olabilir. */
  readonly position: Position | null;
  /** Kapatılan takımın kaptanıydı: bu sezon numarasına kadar (dahil) kaptan olamaz */
  readonly captainBanUntilSeason: number | null;
  /** Oyuncunun kendi isteğiyle isim/ID değiştirdiği son sezon (sezonda 1 hak) */
  readonly identityChangeSeason: number | null;
  readonly status: PlayerStatus;
  readonly staffMessageId: string | null;
  readonly decidedBy: string | null;
  readonly decidedAt: string | null;
  readonly rejectReason: string | null;
  /** ID kanalındaki kartın mesaj ID'si (onaydan sonra). */
  readonly idLogMessageId: string | null;
  readonly createdAt: string;
}

interface Row {
  id: number;
  guild_id: string;
  discord_user_id: string;
  game_name: string;
  game_id: string;
  avatar_path: string;
  position: Position | null;
  captain_ban_until_season: number | null;
  identity_change_season: number | null;
  status: PlayerStatus;
  staff_message_id: string | null;
  decided_by: string | null;
  decided_at: string | null;
  reject_reason: string | null;
  id_log_message_id: string | null;
  created_at: string;
}

const COLUMNS =
  "id, guild_id, discord_user_id, game_name, game_id, avatar_path, position, captain_ban_until_season, identity_change_season, status, staff_message_id, decided_by, decided_at, reject_reason, id_log_message_id, created_at";

function toPlayer(row: Row): Player {
  return {
    id: row.id,
    guildId: row.guild_id,
    discordUserId: row.discord_user_id,
    gameName: row.game_name,
    gameId: row.game_id,
    avatarPath: row.avatar_path,
    position: row.position,
    captainBanUntilSeason: row.captain_ban_until_season,
    identityChangeSeason: row.identity_change_season,
    status: row.status,
    staffMessageId: row.staff_message_id,
    decidedBy: row.decided_by,
    decidedAt: row.decided_at,
    rejectReason: row.reject_reason,
    idLogMessageId: row.id_log_message_id,
    createdAt: row.created_at,
  };
}

/** Aynı Discord hesabı veya aynı oyun ID'si ile aktif kayıt varken ekleme denenirse fırlatılır. */
export class DuplicateRegistrationError extends Error {
  override readonly name = "DuplicateRegistrationError";
  readonly field: "discordUser" | "gameId";
  constructor(field: "discordUser" | "gameId") {
    super(`Aktif kayıt zaten var: ${field}`);
    this.field = field;
  }
}

export function findActiveByUser(db: Database, guildId: string, discordUserId: string): Player | null {
  const row = db
    .prepare(
      `SELECT ${COLUMNS} FROM players
       WHERE guild_id = ? AND discord_user_id = ? AND status IN ('pending', 'approved')`,
    )
    .get(guildId, discordUserId) as Row | undefined;
  return row ? toPlayer(row) : null;
}

export function findActiveByGameId(db: Database, guildId: string, gameId: string): Player | null {
  const row = db
    .prepare(
      `SELECT ${COLUMNS} FROM players
       WHERE guild_id = ? AND game_id = ? AND status IN ('pending', 'approved')`,
    )
    .get(guildId, gameId) as Row | undefined;
  return row ? toPlayer(row) : null;
}

/** Verilen Discord hesaplarından onaylı kaydı olanları döner (Discord ID → Player). */
export function findApprovedByUsers(db: Database, guildId: string, discordUserIds: readonly string[]): Map<string, Player> {
  const result = new Map<string, Player>();
  if (discordUserIds.length === 0) return result;
  const placeholders = discordUserIds.map(() => "?").join(", ");
  const rows = db
    .prepare(
      `SELECT ${COLUMNS} FROM players
       WHERE guild_id = ? AND status = 'approved' AND discord_user_id IN (${placeholders})`,
    )
    .all(guildId, ...discordUserIds) as unknown as Row[];
  for (const row of rows) result.set(row.discord_user_id, toPlayer(row));
  return result;
}

export function findById(db: Database, id: number): Player | null {
  const row = db.prepare(`SELECT ${COLUMNS} FROM players WHERE id = ?`).get(id) as Row | undefined;
  return row ? toPlayer(row) : null;
}

export interface NewRegistration {
  readonly guildId: string;
  readonly discordUserId: string;
  readonly gameName: string;
  readonly gameId: string;
  readonly avatarPath: string;
  readonly position?: Position | null;
}

export function insertPending(db: Database, reg: NewRegistration): Player {
  try {
    const result = db
      .prepare(
        `INSERT INTO players (guild_id, discord_user_id, game_name, game_id, avatar_path, position, status)
         VALUES (?, ?, ?, ?, ?, ?, 'pending')`,
      )
      .run(reg.guildId, reg.discordUserId, reg.gameName, reg.gameId, reg.avatarPath, reg.position ?? null);
    return findById(db, Number(result.lastInsertRowid))!;
  } catch (err) {
    // SQLite mesajı: "UNIQUE constraint failed: players.guild_id, players.discord_user_id" (sütun adları, indeks adı değil)
    const message = (err as Error).message;
    if (message.includes("UNIQUE constraint failed")) {
      if (message.includes("players.discord_user_id")) throw new DuplicateRegistrationError("discordUser");
      if (message.includes("players.game_id")) throw new DuplicateRegistrationError("gameId");
    }
    throw err;
  }
}

export function setStaffMessageId(db: Database, id: number, staffMessageId: string): void {
  db.prepare(
    `UPDATE players SET staff_message_id = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`,
  ).run(staffMessageId, id);
}

export function setIdLogMessageId(db: Database, id: number, messageId: string): void {
  db.prepare(
    `UPDATE players SET id_log_message_id = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`,
  ).run(messageId, id);
}

/** Yalnızca 'pending' durumundaki kaydı onaylar. İki yetkili aynı anda basarsa yalnızca biri true alır. */
export function approve(db: Database, id: number, decidedBy: string): boolean {
  const result = db
    .prepare(
      `UPDATE players
       SET status = 'approved', decided_by = ?, decided_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ? AND status = 'pending'`,
    )
    .run(decidedBy, id);
  return result.changes === 1;
}

/** Yalnızca 'pending' durumundaki kaydı reddeder. */
export function reject(db: Database, id: number, decidedBy: string, reason: string): boolean {
  const result = db
    .prepare(
      `UPDATE players
       SET status = 'rejected', decided_by = ?, reject_reason = ?,
           decided_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ? AND status = 'pending'`,
    )
    .run(decidedBy, reason, id);
  return result.changes === 1;
}

/**
 * Onaylı oyuncunun oyun içi isim/ID'sini değiştirir (yetkili işlemi). Yalnızca 'approved' kayıt güncellenir.
 * Yeni ID başka aktif kayıtta varsa DuplicateRegistrationError("gameId") fırlatılır.
 */
export function updateIdentity(db: Database, id: number, gameName: string, gameId: string): boolean {
  try {
    const result = db
      .prepare(
        `UPDATE players SET game_name = ?, game_id = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ? AND status = 'approved'`,
      )
      .run(gameName, gameId, id);
    return result.changes === 1;
  } catch (err) {
    const message = (err as Error).message;
    if (message.includes("UNIQUE constraint failed") && message.includes("players.game_id")) {
      throw new DuplicateRegistrationError("gameId");
    }
    throw err;
  }
}

export function setIdentityChangeSeason(db: Database, id: number, seasonNumber: number): void {
  db.prepare("UPDATE players SET identity_change_season = ? WHERE id = ?").run(seasonNumber, id);
}

/** Kapatılan takımın kaptanına sonraki sezon kaptanlık yasağı (untilSeason dahil). */
export function setCaptainBan(db: Database, id: number, untilSeason: number): void {
  db.prepare("UPDATE players SET captain_ban_until_season = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?").run(untilSeason, id);
}

/** Onaylı oyuncunun mevkisini değiştirir (yetkili işlemi). */
export function updatePosition(db: Database, id: number, position: Position): boolean {
  const result = db
    .prepare(`UPDATE players SET position = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ? AND status = 'approved'`)
    .run(position, id);
  return result.changes === 1;
}

/** Yetkili kanalına iletilemeyen başvuruyu geri alır (yalnızca bekleyen kayıt silinir). */
export function deletePending(db: Database, id: number): boolean {
  const result = db.prepare("DELETE FROM players WHERE id = ? AND status = 'pending'").run(id);
  return result.changes === 1;
}

export interface DirectEntry {
  readonly guildId: string;
  readonly discordUserId: string;
  readonly gameName: string;
  readonly gameId: string;
  readonly position: Position | null;
  /** Kaydı veritabanına işleyen kişi (başvuran kaptan / transfer eden kaptan). */
  readonly addedBy: string;
}

/**
 * Oyuncuyu yetkili onayı olmadan doğrudan veritabanına (onaylı) işler: takım başvurusu ve transfer bu yoldan
 * oyuncu ekler (ayrı "lige kayıt" adımı yok, 2026-10-07). Ekran görüntüsü yok: avatar_path boş kalır.
 * Kişinin onay bekleyen eski bir kaydı varsa o kayıt onaylanır (bilgileri oyuncunun kendi girdiğidir).
 * Discord hesabı ya da oyun ID'si başka aktif kayıttaysa DuplicateRegistrationError fırlatılır.
 */
export function insertApproved(db: Database, e: DirectEntry): Player {
  const existing = findActiveByUser(db, e.guildId, e.discordUserId);
  if (existing?.status === "approved") throw new DuplicateRegistrationError("discordUser");
  if (existing?.status === "pending") {
    approve(db, existing.id, e.addedBy);
    return findById(db, existing.id)!;
  }
  try {
    const result = db
      .prepare(
        `INSERT INTO players (guild_id, discord_user_id, game_name, game_id, avatar_path, position, status, decided_by, decided_at)
         VALUES (?, ?, ?, ?, '', ?, 'approved', ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`,
      )
      .run(e.guildId, e.discordUserId, e.gameName, e.gameId, e.position, e.addedBy);
    return findById(db, Number(result.lastInsertRowid))!;
  } catch (err) {
    const message = (err as Error).message;
    if (message.includes("UNIQUE constraint failed")) {
      if (message.includes("players.discord_user_id")) throw new DuplicateRegistrationError("discordUser");
      if (message.includes("players.game_id")) throw new DuplicateRegistrationError("gameId");
    }
    throw err;
  }
}
