// Şema değişiklikleri sırayla burada tutulur. Uygulanan migration'lar
// "schema_migrations" tablosuna yazılır; bir migration yalnızca bir kez çalışır.
// KURAL: Uygulanmış bir migration'ı değiştirmeyin; yeni bir tane ekleyin.

export interface Migration {
  readonly id: number;
  readonly name: string;
  readonly sql: string;
}

export const migrations: readonly Migration[] = [
  {
    id: 1,
    name: "guild_settings",
    sql: `
      CREATE TABLE guild_settings (
        guild_id         TEXT PRIMARY KEY,
        staff_channel_id TEXT,
        staff_role_id    TEXT,
        updated_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      );
    `,
  },
  {
    id: 2,
    name: "players",
    sql: `
      ALTER TABLE guild_settings ADD COLUMN registered_role_id TEXT;

      -- Her satır bir kayıt başvurusudur. Onaylanan satır oyuncunun kendisidir;
      -- reddedilen satırlar geçmiş olarak kalır ve yeniden başvuruyu engellemez.
      CREATE TABLE players (
        id               INTEGER PRIMARY KEY,
        guild_id         TEXT NOT NULL,
        discord_user_id  TEXT NOT NULL,
        game_name        TEXT NOT NULL,
        game_id          TEXT NOT NULL,   -- normalize edilmiş: '#' + küçük harf
        avatar_path      TEXT NOT NULL,   -- DATA_DIR'e göre göreli yol
        status           TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')),
        staff_message_id TEXT,
        decided_by       TEXT,
        decided_at       TEXT,
        reject_reason    TEXT,
        created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        updated_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      );

      -- Veritabanı seviyesinde tekillik: bir Discord hesabının ve bir oyun ID'sinin
      -- aynı anda yalnızca bir aktif (bekleyen veya onaylı) kaydı olabilir.
      CREATE UNIQUE INDEX players_active_user
        ON players (guild_id, discord_user_id) WHERE status IN ('pending', 'approved');
      CREATE UNIQUE INDEX players_active_game_id
        ON players (guild_id, game_id) WHERE status IN ('pending', 'approved');
      CREATE INDEX players_status ON players (guild_id, status);
    `,
  },
];
