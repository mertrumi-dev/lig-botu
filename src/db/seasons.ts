// Sezonlar. "Mevcut sezon" = sunucudaki en yüksek numaralı sezon.

import type { Database } from "./index.ts";

export interface Season {
  readonly id: number;
  readonly guildId: string;
  readonly number: number;
  readonly applicationsOpen: boolean;
  readonly createdAt: string;
}

interface Row {
  id: number;
  guild_id: string;
  number: number;
  applications_open: number;
  created_at: string;
}

function toSeason(row: Row): Season {
  return {
    id: row.id,
    guildId: row.guild_id,
    number: row.number,
    applicationsOpen: row.applications_open === 1,
    createdAt: row.created_at,
  };
}

export function getCurrentSeason(db: Database, guildId: string): Season | null {
  const row = db
    .prepare("SELECT * FROM seasons WHERE guild_id = ? ORDER BY number DESC LIMIT 1")
    .get(guildId) as Row | undefined;
  return row ? toSeason(row) : null;
}

export function getSeasonById(db: Database, id: number): Season | null {
  const row = db.prepare("SELECT * FROM seasons WHERE id = ?").get(id) as Row | undefined;
  return row ? toSeason(row) : null;
}

/** Sezonu bulur ya da oluşturur. Eski bir sezon numarası verilirse mevcut sezonun gerisine düşülmez; hata döner. */
export function getOrCreateSeason(db: Database, guildId: string, number: number): Season {
  const existing = db
    .prepare("SELECT * FROM seasons WHERE guild_id = ? AND number = ?")
    .get(guildId, number) as Row | undefined;
  if (existing) return toSeason(existing);

  const current = getCurrentSeason(db, guildId);
  if (current && number < current.number) {
    throw new Error(`Mevcut sezon ${current.number}; daha eski bir sezon (${number}) açılamaz.`);
  }
  const result = db.prepare("INSERT INTO seasons (guild_id, number) VALUES (?, ?)").run(guildId, number);
  return getSeasonById(db, Number(result.lastInsertRowid))!;
}

export function setApplicationsOpen(db: Database, seasonId: number, open: boolean): void {
  db.prepare("UPDATE seasons SET applications_open = ? WHERE id = ?").run(open ? 1 : 0, seasonId);
}
