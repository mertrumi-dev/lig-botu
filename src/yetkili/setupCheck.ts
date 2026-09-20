// Kurulum kontrolü (/durum): ayarlanmamış kanallar (sunucu geneli + bitmemiş liglerin kanalları), kanal başına eksik bot izinleri,
// sunucu izinleri ve rol hiyerarşisi.
// Yalnızca rapor eder; hiçbir şeyi değiştirmez.

import { PermissionFlagsBits, channelMention, type Guild } from "discord.js";
import { listOpenLeagues } from "../db/leagues.ts";
import { getGuildSettings } from "../db/settings.ts";
import { LEAGUE_CHANNEL_SETTINGS } from "../lig/channels.ts";
import type { AppContext } from "../discord/types.ts";
import { CHANNEL_SETTINGS } from "./channels.ts";

const PERM_LABEL: Partial<Record<string, string>> = {
  ViewChannel: "Kanalı Gör",
  SendMessages: "Mesaj Gönder",
  EmbedLinks: "Bağlantı Yerleştir",
  AttachFiles: "Dosya Ekle",
  CreatePublicThreads: "Konu Oluştur",
  SendMessagesInThreads: "Konularda Mesaj",
  ManageMessages: "Mesajları Yönet",
};

function permName(bit: bigint): string {
  const entry = Object.entries(PermissionFlagsBits).find(([, v]) => v === bit);
  return entry ? (PERM_LABEL[entry[0]] ?? entry[0]) : String(bit);
}

/** Kontrol satırları: "✅ …" ya da "⚠️ …". */
export async function runSetupCheck(ctx: AppContext, guild: Guild): Promise<string[]> {
  const lines: string[] = [];
  const settings = getGuildSettings(ctx.db, guild.id);
  const me = guild.members.me ?? (await guild.members.fetchMe().catch(() => null));

  const checkChannel = async (label: string, id: string | null, needs: readonly bigint[], optional: boolean): Promise<void> => {
    if (!id) {
      lines.push(optional ? `ℹ️ ${label}: ayarlanmamış` : `⚠️ ${label}: ayarlanmamış`);
      return;
    }
    const channel = await guild.channels.fetch(id).catch(() => null);
    if (!channel || !channel.isTextBased()) {
      lines.push(`⚠️ ${label}: kanal bulunamadı (${channelMention(id)})`);
      return;
    }
    const missing = me ? needs.filter((p) => !channel.permissionsFor(me).has(p)) : [];
    lines.push(missing.length === 0 ? `✅ ${label}: ${channelMention(id)}` : `⚠️ ${label}: ${channelMention(id)} — eksik izin: ${missing.map(permName).join(", ")}`);
  };
  for (const s of CHANNEL_SETTINGS) await checkChannel(s.label, settings[s.key], s.needs, Boolean(s.optional));
  // Lige özel kanallar: bitmemiş her lig için (lig kartı → Kanallar).
  for (const league of listOpenLeagues(ctx.db, guild.id)) {
    await checkChannel(`${league.name} · Fikstür`, league.fixtureChannelId, [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.AttachFiles], false);
    await checkChannel(`${league.name} · Puan durumu`, league.standingsChannelId, [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.AttachFiles], false);
    for (const s of LEAGUE_CHANNEL_SETTINGS) await checkChannel(`${league.name} · ${s.label.replace(" (isteğe bağlı)", "")}`, league[s.key], s.needs, Boolean(s.optional));
  }

  if (me) {
    const guildPerms: Array<[bigint, string]> = [
      [PermissionFlagsBits.ManageRoles, "Rolleri Yönet (takım/kayıt rolleri)"],
      [PermissionFlagsBits.ManageNicknames, "Takma Adları Yönet"],
      [PermissionFlagsBits.ManageGuildExpressions, "İfadeleri Yönet (takım emojileri)"],
    ];
    for (const [bit, label] of guildPerms) lines.push(me.permissions.has(bit) ? `✅ ${label}` : `⚠️ ${label}: yok`);
    // Rol hiyerarşisi: botun en yüksek rolü, yönettiği rollerin (kayıtlı, kaptan, takım rolleri) üstünde olmalı.
    const managed = [settings.registeredRoleId, settings.captainRoleId, ...(ctx.db.prepare("SELECT role_id FROM team_applications WHERE role_id IS NOT NULL").all() as Array<{ role_id: string }>).map((r) => r.role_id)].filter(Boolean) as string[];
    const above = managed.filter((rid) => {
      const role = guild.roles.cache.get(rid);
      return role && role.position >= me.roles.highest.position;
    });
    lines.push(above.length === 0 ? "✅ Rol hiyerarşisi: bot rolü yönettiği rollerin üstünde" : `⚠️ Rol hiyerarşisi: ${above.length} rol bot rolünün üstünde/eşit (${above.map((r) => `<@&${r}>`).join(", ")}) — bot bu rolleri veremez`);
  }
  if (!settings.staffRoleId) lines.push("⚠️ Yetkili rolü ayarlanmamış (`/ayar yetkili-rol`)");
  if (!settings.registeredRoleId) lines.push("⚠️ Kayıtlı rolü ayarlanmamış (`/ayar kayitli-rol`)");
  return lines;
}
