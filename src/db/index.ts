// Veritabanı: Node'un yerleşik SQLite modülü (node:sqlite), tek dosya.
// Ek paket veya derleme gerekmez. Tüm çağrılar senkron ve tek bağlantı üzerinden.

import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { log } from "../logger.ts";
import { migrations } from "./migrations.ts";

export type Database = DatabaseSync;

export function openDatabase(dataDir: string): Database {
  mkdirSync(dataDir, { recursive: true });
  const path = join(dataDir, "lig.sqlite");
  const db = new DatabaseSync(path);

  // WAL: okuma/yazma çakışmalarını azaltır. busy_timeout: kilitliyse 5 sn bekler.
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA busy_timeout = 5000;");

  runMigrations(db);
  log.info("Veritabanı açıldı", { path, schemaVersion: currentSchemaVersion(db) });
  return db;
}

function runMigrations(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id         INTEGER PRIMARY KEY,
      name       TEXT NOT NULL,
      applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
  `);

  const applied = new Set(
    (db.prepare("SELECT id FROM schema_migrations").all() as Array<{ id: number }>).map((row) => row.id),
  );
  const insert = db.prepare("INSERT INTO schema_migrations (id, name) VALUES (?, ?)");

  let previousId = 0;
  for (const migration of migrations) {
    if (migration.id <= previousId) {
      throw new Error(`Migration sırası bozuk: ${migration.id} (${migration.name}) önceki ${previousId}'den büyük olmalı`);
    }
    previousId = migration.id;
    if (applied.has(migration.id)) continue;

    db.exec("BEGIN");
    try {
      db.exec(migration.sql);
      insert.run(migration.id, migration.name);
      db.exec("COMMIT");
      log.info("Migration uygulandı", { id: migration.id, name: migration.name });
    } catch (err) {
      db.exec("ROLLBACK");
      throw new Error(`Migration ${migration.id} (${migration.name}) başarısız: ${(err as Error).message}`);
    }
  }
}

export function currentSchemaVersion(db: Database): number {
  const row = db.prepare("SELECT COALESCE(MAX(id), 0) AS version FROM schema_migrations").get() as { version: number };
  return row.version;
}

/** Sağlık kontrolü: veritabanı gerçekten cevap veriyor mu? */
export function pingDatabase(db: Database): boolean {
  try {
    const row = db.prepare("SELECT 1 AS ok").get() as { ok: number } | undefined;
    return row?.ok === 1;
  } catch (err) {
    log.error("Veritabanı sağlık kontrolü başarısız", { err });
    return false;
  }
}
