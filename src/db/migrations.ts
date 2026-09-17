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
];
