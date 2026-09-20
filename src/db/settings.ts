// Sunucu ayarları (yetkili kanalı, yetkili rolü, kayıtlı rolü, log kanalı, kaptan rolü, ID kanalı). Tek satır / sunucu.

import type { Database } from "./index.ts";

export interface GuildSettings {
  readonly guildId: string;
  readonly staffChannelId: string | null;
  readonly staffRoleId: string | null;
  readonly registeredRoleId: string | null;
  readonly logChannelId: string | null;
  readonly captainRoleId: string | null;
  readonly idChannelId: string | null;
  /** Maç sonuçlarının onay için düştüğü kanal (kaptanlar + yetkililer) */
  readonly resultReviewChannelId: string | null;
  /** Onaylanan maç sonuçlarının yayınlandığı kanal */
  readonly resultsChannelId: string | null;
  /** Sonuç mesajlarındaki gol / asist / CS emojileri (<:ad:id> ya da unicode); yoksa varsayılan */
  readonly goalEmoji: string | null;
  readonly assistEmoji: string | null;
  readonly csEmoji: string | null;
  /** Saat ayarlama kanalı (haftalık "Saat Ayarla" mesajı ve teklifler) */
  readonly scheduleChannelId: string | null;
  /** Günün maçları kanalı (kesinleşen maç saatleri, ertelemeler) */
  readonly dailyMatchesChannelId: string | null;
  /** Krallık kanalı (istatistik liderleri, maçın adamı, haftanın takımı görselleri) */
  readonly kingsChannelId: string | null;
  /** Kurallar kanalı ve oradaki sabit kural kartı mesajı */
  readonly rulesChannelId: string | null;
  readonly rulesMessageId: string | null;
  /** Duyuru kanalı (isteğe bağlı): takım adı/logo değişikliği, takım geçişi, sezon takımları */
  readonly announceChannelId: string | null;
  /** İsteğe bağlı: haftanın oyuncusu (maçın adamı) ve haftanın takımı için ayrı kanallar; boşsa krallık kanalı */
  readonly potwChannelId: string | null;
  readonly totwChannelId: string | null;
}

interface Row {
  guild_id: string;
  staff_channel_id: string | null;
  staff_role_id: string | null;
  registered_role_id: string | null;
  log_channel_id: string | null;
  captain_role_id: string | null;
  id_channel_id: string | null;
  result_review_channel_id: string | null;
  results_channel_id: string | null;
  goal_emoji: string | null;
  assist_emoji: string | null;
  cs_emoji: string | null;
  schedule_channel_id: string | null;
  daily_matches_channel_id: string | null;
  kings_channel_id: string | null;
  rules_channel_id: string | null;
  rules_message_id: string | null;
  announce_channel_id: string | null;
  potw_channel_id: string | null;
  totw_channel_id: string | null;
}

export function getGuildSettings(db: Database, guildId: string): GuildSettings {
  const row = db
    .prepare(
      `SELECT guild_id, staff_channel_id, staff_role_id, registered_role_id, log_channel_id, captain_role_id, id_channel_id,
              result_review_channel_id, results_channel_id, goal_emoji, assist_emoji, cs_emoji, schedule_channel_id, daily_matches_channel_id, kings_channel_id, rules_channel_id, rules_message_id, announce_channel_id, potw_channel_id, totw_channel_id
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
    idChannelId: row?.id_channel_id ?? null,
    resultReviewChannelId: row?.result_review_channel_id ?? null,
    resultsChannelId: row?.results_channel_id ?? null,
    goalEmoji: row?.goal_emoji ?? null,
    assistEmoji: row?.assist_emoji ?? null,
    csEmoji: row?.cs_emoji ?? null,
    scheduleChannelId: row?.schedule_channel_id ?? null,
    dailyMatchesChannelId: row?.daily_matches_channel_id ?? null,
    kingsChannelId: row?.kings_channel_id ?? null,
    rulesChannelId: row?.rules_channel_id ?? null,
    rulesMessageId: row?.rules_message_id ?? null,
    announceChannelId: row?.announce_channel_id ?? null,
    potwChannelId: row?.potw_channel_id ?? null,
    totwChannelId: row?.totw_channel_id ?? null,
  };
}

export type SettingKey =
  | "staffChannelId" | "staffRoleId" | "registeredRoleId" | "logChannelId" | "captainRoleId" | "idChannelId"
  | "resultReviewChannelId" | "resultsChannelId" | "goalEmoji" | "assistEmoji" | "csEmoji"
  | "scheduleChannelId" | "dailyMatchesChannelId" | "kingsChannelId" | "rulesChannelId" | "rulesMessageId" | "announceChannelId" | "potwChannelId" | "totwChannelId";

const COLUMN: Record<SettingKey, string> = {
  staffChannelId: "staff_channel_id",
  staffRoleId: "staff_role_id",
  registeredRoleId: "registered_role_id",
  logChannelId: "log_channel_id",
  captainRoleId: "captain_role_id",
  idChannelId: "id_channel_id",
  resultReviewChannelId: "result_review_channel_id",
  resultsChannelId: "results_channel_id",
  goalEmoji: "goal_emoji",
  assistEmoji: "assist_emoji",
  csEmoji: "cs_emoji",
  scheduleChannelId: "schedule_channel_id",
  dailyMatchesChannelId: "daily_matches_channel_id",
  kingsChannelId: "kings_channel_id",
  rulesChannelId: "rules_channel_id",
  rulesMessageId: "rules_message_id",
  announceChannelId: "announce_channel_id",
  potwChannelId: "potw_channel_id",
  totwChannelId: "totw_channel_id",
};

export function setGuildSetting(db: Database, guildId: string, key: SettingKey, value: string): void {
  const column = COLUMN[key];
  db.prepare(
    `INSERT INTO guild_settings (guild_id, ${column}) VALUES (?, ?)
     ON CONFLICT (guild_id) DO UPDATE SET ${column} = excluded.${column},
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
  ).run(guildId, value);
}
