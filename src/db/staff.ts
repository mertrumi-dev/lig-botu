// Kişiye verilen bot yetkileri deposu. (sunucu, kullanıcı, yetki) üçlüsü tekildir; tekrar verme sessizce yok sayılır.

import type { Database } from "./index.ts";

export interface StaffGrant {
  readonly discordUserId: string;
  readonly permission: string;
  readonly grantedBy: string;
  readonly grantedAt: string;
}

interface Row {
  discord_user_id: string;
  permission: string;
  granted_by: string;
  granted_at: string;
}

function toGrant(row: Row): StaffGrant {
  return { discordUserId: row.discord_user_id, permission: row.permission, grantedBy: row.granted_by, grantedAt: row.granted_at };
}

export function listGrants(db: Database, guildId: string): StaffGrant[] {
  const rows = db
    .prepare(
      `SELECT discord_user_id, permission, granted_by, granted_at FROM staff_permissions
       WHERE guild_id = ? ORDER BY discord_user_id, permission`,
    )
    .all(guildId) as unknown as Row[];
  return rows.map(toGrant);
}

/** Sunucuda o yetkiye sahip kişi sayısı (ör. ana yönetici var mı). */
export function countGrants(db: Database, guildId: string, permission: string): number {
  const row = db.prepare("SELECT COUNT(*) AS n FROM staff_permissions WHERE guild_id = ? AND permission = ?").get(guildId, permission) as { n: number };
  return row.n;
}

export function hasGrant(db: Database, guildId: string, discordUserId: string, permission: string): boolean {
  const row = db
    .prepare("SELECT 1 AS ok FROM staff_permissions WHERE guild_id = ? AND discord_user_id = ? AND permission = ?")
    .get(guildId, discordUserId, permission);
  return row !== undefined;
}

/** true = yeni verildi; false = zaten vardı. */
export function grant(db: Database, guildId: string, discordUserId: string, permission: string, grantedBy: string): boolean {
  const result = db
    .prepare(
      `INSERT OR IGNORE INTO staff_permissions (guild_id, discord_user_id, permission, granted_by) VALUES (?, ?, ?, ?)`,
    )
    .run(guildId, discordUserId, permission, grantedBy);
  return result.changes === 1;
}

/** true = alındı; false = zaten yoktu. */
export function revoke(db: Database, guildId: string, discordUserId: string, permission: string): boolean {
  const result = db
    .prepare("DELETE FROM staff_permissions WHERE guild_id = ? AND discord_user_id = ? AND permission = ?")
    .run(guildId, discordUserId, permission);
  return result.changes === 1;
}

/**
 * Kişinin `manageable` listesindeki yetkilerini tam olarak `selected` yapar: seçilmeyenler alınır, yeni seçilenler verilir.
 * Listede olmayan yetkilere (ör. ana-yonetici) dokunmaz. Tek işlem (transaction).
 */
export function setGrants(
  db: Database,
  guildId: string,
  discordUserId: string,
  manageable: readonly string[],
  selected: readonly string[],
  grantedBy: string,
): { added: string[]; removed: string[] } {
  const wanted = new Set(selected.filter((p) => manageable.includes(p)));
  const current = new Set(
    listGrants(db, guildId)
      .filter((g) => g.discordUserId === discordUserId && manageable.includes(g.permission))
      .map((g) => g.permission),
  );
  const added = [...wanted].filter((p) => !current.has(p));
  const removed = [...current].filter((p) => !wanted.has(p));

  db.exec("BEGIN");
  try {
    for (const p of added) grant(db, guildId, discordUserId, p, grantedBy);
    for (const p of removed) revoke(db, guildId, discordUserId, p);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  return { added, removed };
}
