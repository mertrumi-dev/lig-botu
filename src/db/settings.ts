// Sunucu ayarları (yetkili kanalı, yetkili rolü, kayıtlı rolü, log kanalı, kaptan rolü, ID kanalı, kurallar kanalı, emojiler). Tek satır / sunucu.
// Maç / krallık / duyuru kanalları lige özeldir (leagues tablosu; migration 25) — buradaki eski sütunlar okunmaz.

import type { Database } from "./index.ts";

export interface GuildSettings {
  readonly guildId: string;
  readonly staffChannelId: string | null;
  readonly staffRoleId: string | null;
  readonly registeredRoleId: string | null;
  readonly logChannelId: string | null;
  readonly captainRoleId: string | null;
  readonly idChannelId: string | null;
  /** Sonuç mesajlarındaki gol / asist / CS emojileri (<:ad:id> ya da unicode); yoksa varsayılan */
  readonly goalEmoji: string | null;
  readonly assistEmoji: string | null;
  readonly csEmoji: string | null;
  /** Kurallar kanalı ve oradaki sabit kural kartı mesajı */
  readonly rulesChannelId: string | null;
  readonly rulesMessageId: string | null;
  /** Kural kartı sayfalarının mesaj ID'leri (JSON dizi) */
  readonly rulesMessageIds: string | null;
  /** ELO / Rush / Ranked kanalları ve sabit mesajları */
  readonly eloQueueChannelId: string | null;
  readonly rankedChannelId: string | null;
  readonly eloMatchChannelId: string | null;
  readonly eloResultsChannelId: string | null;
  readonly eloLeaderboardChannelId: string | null;
  readonly eloQueueMessageId: string | null;
  readonly rankedMessageId: string | null;
  readonly eloLeaderboardMessageId: string | null;
  /** Ranked (ayrı sistem): maç konuları, sonuçlar, liderlik kanalı ve sabit liderlik mesajı */
  readonly rankedMatchChannelId: string | null;
  readonly rankedResultsChannelId: string | null;
  readonly rankedLeaderboardChannelId: string | null;
  readonly rankedLeaderboardMessageId: string | null;
  /** Hazırlık Maçı (puansız 4v4): tek kanal ve sabit panel mesajı */
  readonly scrimChannelId: string | null;
  readonly scrimMessageId: string | null;
  /** Yeni Hazırlık Maçı (2026-10-08): eşleşmenin yazıyla duyurulduğu sohbet kanalı, TYL HZ rolü, kanaldaki yeni panel mesajı */
  readonly scrimChatChannelId: string | null;
  readonly scrimRoleId: string | null;
  readonly hzPanelMessageId: string | null;
}

interface Row {
  guild_id: string;
  staff_channel_id: string | null;
  staff_role_id: string | null;
  registered_role_id: string | null;
  log_channel_id: string | null;
  captain_role_id: string | null;
  id_channel_id: string | null;
  goal_emoji: string | null;
  assist_emoji: string | null;
  cs_emoji: string | null;
  rules_channel_id: string | null;
  rules_message_id: string | null;
  rules_message_ids: string | null;
  elo_queue_channel_id: string | null;
  ranked_channel_id: string | null;
  elo_match_channel_id: string | null;
  elo_results_channel_id: string | null;
  elo_leaderboard_channel_id: string | null;
  elo_queue_message_id: string | null;
  ranked_message_id: string | null;
  elo_leaderboard_message_id: string | null;
  ranked_match_channel_id: string | null;
  ranked_results_channel_id: string | null;
  ranked_leaderboard_channel_id: string | null;
  ranked_leaderboard_message_id: string | null;
  scrim_channel_id: string | null;
  scrim_message_id: string | null;
  scrim_chat_channel_id: string | null;
  scrim_role_id: string | null;
  hz_panel_message_id: string | null;
}

export function getGuildSettings(db: Database, guildId: string): GuildSettings {
  const row = db
    .prepare(
      `SELECT guild_id, staff_channel_id, staff_role_id, registered_role_id, log_channel_id, captain_role_id, id_channel_id,
              goal_emoji, assist_emoji, cs_emoji, rules_channel_id, rules_message_id, rules_message_ids,
              elo_queue_channel_id, ranked_channel_id, elo_match_channel_id, elo_results_channel_id, elo_leaderboard_channel_id,
              elo_queue_message_id, ranked_message_id, elo_leaderboard_message_id,
              ranked_match_channel_id, ranked_results_channel_id, ranked_leaderboard_channel_id, ranked_leaderboard_message_id,
              scrim_channel_id, scrim_message_id, scrim_chat_channel_id, scrim_role_id, hz_panel_message_id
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
    goalEmoji: row?.goal_emoji ?? null,
    assistEmoji: row?.assist_emoji ?? null,
    csEmoji: row?.cs_emoji ?? null,
    rulesChannelId: row?.rules_channel_id ?? null,
    rulesMessageId: row?.rules_message_id ?? null,
    rulesMessageIds: row?.rules_message_ids ?? null,
    eloQueueChannelId: row?.elo_queue_channel_id ?? null,
    rankedChannelId: row?.ranked_channel_id ?? null,
    eloMatchChannelId: row?.elo_match_channel_id ?? null,
    eloResultsChannelId: row?.elo_results_channel_id ?? null,
    eloLeaderboardChannelId: row?.elo_leaderboard_channel_id ?? null,
    eloQueueMessageId: row?.elo_queue_message_id ?? null,
    rankedMessageId: row?.ranked_message_id ?? null,
    eloLeaderboardMessageId: row?.elo_leaderboard_message_id ?? null,
    rankedMatchChannelId: row?.ranked_match_channel_id ?? null,
    rankedResultsChannelId: row?.ranked_results_channel_id ?? null,
    rankedLeaderboardChannelId: row?.ranked_leaderboard_channel_id ?? null,
    rankedLeaderboardMessageId: row?.ranked_leaderboard_message_id ?? null,
    scrimChannelId: row?.scrim_channel_id ?? null,
    scrimMessageId: row?.scrim_message_id ?? null,
    scrimChatChannelId: row?.scrim_chat_channel_id ?? null,
    scrimRoleId: row?.scrim_role_id ?? null,
    hzPanelMessageId: row?.hz_panel_message_id ?? null,
  };
}

export type SettingKey =
  | "staffChannelId" | "staffRoleId" | "registeredRoleId" | "logChannelId" | "captainRoleId" | "idChannelId"
  | "goalEmoji" | "assistEmoji" | "csEmoji" | "rulesChannelId" | "rulesMessageId" | "rulesMessageIds"
  | "eloQueueChannelId" | "rankedChannelId" | "eloMatchChannelId" | "eloResultsChannelId" | "eloLeaderboardChannelId"
  | "eloQueueMessageId" | "rankedMessageId" | "eloLeaderboardMessageId"
  | "rankedMatchChannelId" | "rankedResultsChannelId" | "rankedLeaderboardChannelId" | "rankedLeaderboardMessageId"
  | "scrimChannelId" | "scrimMessageId" | "scrimChatChannelId" | "scrimRoleId" | "hzPanelMessageId";

const COLUMN: Record<SettingKey, string> = {
  staffChannelId: "staff_channel_id",
  staffRoleId: "staff_role_id",
  registeredRoleId: "registered_role_id",
  logChannelId: "log_channel_id",
  captainRoleId: "captain_role_id",
  idChannelId: "id_channel_id",
  goalEmoji: "goal_emoji",
  assistEmoji: "assist_emoji",
  csEmoji: "cs_emoji",
  rulesChannelId: "rules_channel_id",
  rulesMessageId: "rules_message_id",
  rulesMessageIds: "rules_message_ids",
  eloQueueChannelId: "elo_queue_channel_id",
  rankedChannelId: "ranked_channel_id",
  eloMatchChannelId: "elo_match_channel_id",
  eloResultsChannelId: "elo_results_channel_id",
  eloLeaderboardChannelId: "elo_leaderboard_channel_id",
  eloQueueMessageId: "elo_queue_message_id",
  rankedMessageId: "ranked_message_id",
  eloLeaderboardMessageId: "elo_leaderboard_message_id",
  rankedMatchChannelId: "ranked_match_channel_id",
  rankedResultsChannelId: "ranked_results_channel_id",
  rankedLeaderboardChannelId: "ranked_leaderboard_channel_id",
  rankedLeaderboardMessageId: "ranked_leaderboard_message_id",
  scrimChannelId: "scrim_channel_id",
  scrimMessageId: "scrim_message_id",
  scrimChatChannelId: "scrim_chat_channel_id",
  scrimRoleId: "scrim_role_id",
  hzPanelMessageId: "hz_panel_message_id",
};

export function setGuildSetting(db: Database, guildId: string, key: SettingKey, value: string): void {
  const column = COLUMN[key];
  db.prepare(
    `INSERT INTO guild_settings (guild_id, ${column}) VALUES (?, ?)
     ON CONFLICT (guild_id) DO UPDATE SET ${column} = excluded.${column},
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
  ).run(guildId, value);
}
