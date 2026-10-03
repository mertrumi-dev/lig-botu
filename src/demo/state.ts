// Demo lig senaryosunun durumu (migration 30). Demo'nun oluşturduğu oyuncu kayıtları ve takımlar işaretlenir; Temizle yalnızca
// bunları siler. Etiket bastırma ve DM atlama da buradan okunur (demo sürerken kimseye bildirim gitmez).

import type { Database } from "../db/index.ts";

export type DemoStatus = "prepared" | "running" | "paused" | "finished";

export interface DemoRun {
  readonly guildId: string;
  readonly status: DemoStatus;
  /** Bir adım ile sonraki arasındaki saniye (hız). */
  readonly paceSec: number;
  readonly profileChannelId: string | null;
  readonly sourceRoleId: string;
  readonly createdBy: string;
  readonly createdAt: string;
}

/** Hız seçenekleri: adım aralığı (sn) → bir hafta yaklaşık kaç dakika sürer. */
export const PACES = [
  { sec: 3, label: "Hızlı", hint: "hafta ~2-3 dk, sezon ~35 dk" },
  { sec: 6, label: "Normal", hint: "hafta ~5 dk, sezon ~70 dk" },
  { sec: 12, label: "Yavaş", hint: "hafta ~10 dk, sezon ~2,5 saat" },
] as const;

interface Row {
  guild_id: string;
  status: DemoStatus;
  pace_sec: number;
  profile_channel_id: string | null;
  source_role_id: string;
  created_by: string;
  created_at: string;
}

export function getDemo(db: Database, guildId: string): DemoRun | null {
  const r = db.prepare("SELECT * FROM demo_runs WHERE guild_id = ?").get(guildId) as Row | undefined;
  return r
    ? { guildId: r.guild_id, status: r.status, paceSec: r.pace_sec, profileChannelId: r.profile_channel_id, sourceRoleId: r.source_role_id, createdBy: r.created_by, createdAt: r.created_at }
    : null;
}

export function createDemo(db: Database, guildId: string, sourceRoleId: string, by: string): void {
  db.prepare("INSERT INTO demo_runs (guild_id, status, source_role_id, created_by) VALUES (?, 'prepared', ?, ?)").run(guildId, sourceRoleId, by);
}

export function setDemoStatus(db: Database, guildId: string, status: DemoStatus): void {
  db.prepare("UPDATE demo_runs SET status = ? WHERE guild_id = ?").run(status, guildId);
}

export function setDemoPace(db: Database, guildId: string, paceSec: number): void {
  db.prepare("UPDATE demo_runs SET pace_sec = ? WHERE guild_id = ?").run(paceSec, guildId);
}

export function setDemoProfileChannel(db: Database, guildId: string, channelId: string | null): void {
  db.prepare("UPDATE demo_runs SET profile_channel_id = ? WHERE guild_id = ?").run(channelId, guildId);
}

export function addDemoPlayer(db: Database, guildId: string, playerId: number, discordUserId: string, roleAdded: boolean): void {
  db.prepare("INSERT OR IGNORE INTO demo_players (guild_id, player_id, discord_user_id, role_added) VALUES (?, ?, ?, ?)").run(guildId, playerId, discordUserId, roleAdded ? 1 : 0);
}

export function addDemoTeam(db: Database, guildId: string, applicationId: number): void {
  db.prepare("INSERT OR IGNORE INTO demo_teams (guild_id, application_id) VALUES (?, ?)").run(guildId, applicationId);
}

export function demoPlayers(db: Database, guildId: string): Array<{ playerId: number; discordUserId: string; roleAdded: boolean }> {
  const rows = db.prepare("SELECT player_id, discord_user_id, role_added FROM demo_players WHERE guild_id = ? ORDER BY player_id").all(guildId) as Array<{ player_id: number; discord_user_id: string; role_added: number }>;
  return rows.map((r) => ({ playerId: r.player_id, discordUserId: r.discord_user_id, roleAdded: r.role_added === 1 }));
}

export function demoTeamIds(db: Database, guildId: string): number[] {
  return (db.prepare("SELECT application_id FROM demo_teams WHERE guild_id = ? ORDER BY application_id").all(guildId) as Array<{ application_id: number }>).map((r) => r.application_id);
}

/** Demo sürüyor mu (hazırlandı / oynuyor / duraklatıldı)? Bitmiş ya da hiç yoksa hayır. */
export function demoActive(db: Database, guildId: string): boolean {
  const s = getDemo(db, guildId)?.status;
  return s === "prepared" || s === "running" || s === "paused";
}

/** Bu kişi demo oyuncusu mu? (DM atlamak için) */
export function isDemoUser(db: Database, discordUserId: string): boolean {
  return db.prepare("SELECT 1 FROM demo_players WHERE discord_user_id = ?").get(discordUserId) !== undefined;
}

/** Demo sürerken botun attığı bir mesaj ya da açtığı konu (Temizle'de silinir). */
export function addDemoMessage(db: Database, guildId: string, channelId: string, messageId: string, isThread: boolean): void {
  db.prepare("INSERT OR IGNORE INTO demo_messages (guild_id, channel_id, message_id, is_thread) VALUES (?, ?, ?, ?)").run(guildId, channelId, messageId, isThread ? 1 : 0);
}

export function demoMessages(db: Database, guildId: string): Array<{ channelId: string; messageId: string; isThread: boolean }> {
  const rows = db.prepare("SELECT channel_id, message_id, is_thread FROM demo_messages WHERE guild_id = ? ORDER BY message_id").all(guildId) as Array<{ channel_id: string; message_id: string; is_thread: number }>;
  return rows.map((r) => ({ channelId: r.channel_id, messageId: r.message_id, isThread: r.is_thread === 1 }));
}

export function deleteDemoRecords(db: Database, guildId: string): void {
  db.prepare("DELETE FROM demo_messages WHERE guild_id = ?").run(guildId);
  db.prepare("DELETE FROM demo_players WHERE guild_id = ?").run(guildId);
  db.prepare("DELETE FROM demo_teams WHERE guild_id = ?").run(guildId);
  db.prepare("DELETE FROM demo_runs WHERE guild_id = ?").run(guildId);
}
