// /durum — botun ayakta olup olmadığını, gecikmeyi, veritabanı sağlığını ve kurulum kontrolünü (kanallar, izinler, roller) gösterir.
// Yalnızca "Sunucuyu Yönet" yetkisi olanlara görünür; cevap kanalda herkese açıktır.

import {
  InteractionContextType,
  PermissionFlagsBits,
  SlashCommandBuilder,
  version as discordJsVersion,
} from "discord.js";
import { currentSchemaVersion, pingDatabase } from "../../db/index.ts";
import { runSetupCheck } from "../../yetkili/setupCheck.ts";
import type { SlashCommand } from "../types.ts";
import { UI_COLORS, ui } from "../ui.ts";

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
    await interaction.deferReply();
    const dbHealthy = pingDatabase(ctx.db);
    const schemaVersion = dbHealthy ? currentSchemaVersion(ctx.db) : null;
    const wsPing = ctx.client.ws.ping;

    const embed = ui
      .info("🤖 Bot Durumu")
      .setColor(dbHealthy ? UI_COLORS.success : UI_COLORS.warning)
      .addFields(
        { name: "Durum", value: dbHealthy ? "🟢 Çalışıyor" : "🟠 Veritabanı sorunlu", inline: true },
        { name: "Gecikme", value: wsPing >= 0 ? `${Math.round(wsPing)} ms` : "henüz ölçülmedi", inline: true },
        { name: "Çalışma süresi", value: formatUptime(Date.now() - ctx.startedAt), inline: true },
        { name: "Veritabanı", value: dbHealthy ? `Sağlıklı · şema v${schemaVersion}` : "YANIT VERMİYOR", inline: true },
        { name: "Sürüm", value: `Node ${process.version} · discord.js ${discordJsVersion}`, inline: true },
      );
    const check = await runSetupCheck(ctx, interaction.guild);
    const problems = check.filter((l) => l.startsWith("⚠️"));
    embed.addFields({ name: `Kurulum kontrolü (${problems.length === 0 ? "sorun yok" : `${problems.length} uyarı`})`, value: (problems.length === 0 ? check : problems).join("\n").slice(0, 1024) || "—" });
    if (problems.length > 0 && dbHealthy) embed.setColor(UI_COLORS.warning);

    await interaction.editReply({ embeds: [embed] });
  },
};
