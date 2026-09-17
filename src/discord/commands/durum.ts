// /durum — botun ayakta olup olmadığını, gecikmeyi ve veritabanı sağlığını gösterir.
// Yalnızca "Sunucuyu Yönet" yetkisi olanlara görünür; cevap sadece komutu yazana gösterilir.

import {
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  version as discordJsVersion,
} from "discord.js";
import { currentSchemaVersion, pingDatabase } from "../../db/index.ts";
import type { SlashCommand } from "../types.ts";

function formatUptime(ms: number): string {
  const totalMinutes = Math.floor(ms / 60_000);
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  const parts: string[] = [];
  if (days > 0) parts.push(`${days} gün`);
  if (hours > 0) parts.push(`${hours} sa`);
  parts.push(`${minutes} dk`);
  return parts.join(" ");
}

export const durum: SlashCommand = {
  data: new SlashCommandBuilder()
    .setName("durum")
    .setDescription("Botun çalışma durumunu gösterir")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setContexts(InteractionContextType.Guild)
    .toJSON(),

  async execute(interaction, ctx) {
    const dbHealthy = pingDatabase(ctx.db);
    const schemaVersion = dbHealthy ? currentSchemaVersion(ctx.db) : null;
    const wsPing = ctx.client.ws.ping;

    const lines = [
      dbHealthy ? "🟢 **Bot çalışıyor**" : "🟠 **Bot çalışıyor, veritabanı sorunlu**",
      `Gecikme: ${wsPing >= 0 ? `${Math.round(wsPing)} ms` : "henüz ölçülmedi"}`,
      `Çalışma süresi: ${formatUptime(Date.now() - ctx.startedAt)}`,
      `Veritabanı: ${dbHealthy ? `sağlıklı (şema v${schemaVersion})` : "YANIT VERMİYOR"}`,
      `Sürüm: Node ${process.version} · discord.js ${discordJsVersion}`,
    ];

    await interaction.reply({ content: lines.join("\n"), flags: MessageFlags.Ephemeral });
  },
};
