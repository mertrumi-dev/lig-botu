// Sunucu ayarları (yetkili kanalı, yetkili rolü, kayıtlı rolü, log kanalı, kaptan rolü). Tek satır / sunucu.

import type { Database } from "./index.ts";

export interface GuildSettings {
  readonly guildId: string;
  readonly staffChannelId: string | null;
  readonly staffRoleId: string | null;
  readonly registeredRoleId: string | null;
  readonly logChannelId: string | null;
  readonly captainRoleId: string | null;
}

interface Row {
  guild_id: string;
  staff_channel_id: string | null;
  staff_role_id: string | null;
  registered_role_id: string | null;
  log_channel_id: string | null;
  captain_role_id: string | null;
}

export function getGuildSettings(db: Database, guildId: string): GuildSettings {
  const row = db
    .prepare(
      `SELECT guild_id, staff_channel_id, staff_role_id, registered_role_id, log_channel_id, captain_role_id
       FROM guild_settings WHERE guild_id = ?`,
    )
    .get(guildId) as Row | undefined;
  return {
    guildId,
    staffChannelId: row?.staff_channel_id ?? null,
    staffRoleId: row?.staff_role_id ?? null,
    registeredRoleId: row?.registered_role_id ?? null,
    logChannelId: row?.log_channel_id ?? null,
    captainRoleId: row?.captain_role_id ?? null,
  };
}

export type SettingKey = "staffChannelId" | "staffRoleId" | "registeredRoleId" | "logChannelId" | "captainRoleId";

const COLUMN: Record<SettingKey, string> = {
  staffChannelId: "staff_channel_id",
  staffRoleId: "staff_role_id",
  registeredRoleId: "registered_role_id",
  logChannelId: "log_channel_id",
  captainRoleId: "captain_role_id",
};

export function setGuildSetting(db: Database, guildId: string, key: SettingKey, value: string): void {
  const column = COLUMN[key];
  db.prepare(
    `INSERT INTO guild_settings (guild_id, ${column}) VALUES (?, ?)
     ON CONFLICT (guild_id) DO UPDATE SET ${column} = excluded.${column},
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
  ).run(guildId, value);
}
