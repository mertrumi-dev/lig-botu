// /gecmis — onur listesi: arşivlenmiş sezonlar (şampiyon, krallar, sezonun takımı). Herkese açık.
//   /gecmis            → tüm sezonların şampiyon özeti
//   /gecmis sezon:15   → o sezonun lig(ler)inin tam özeti

import { InteractionContextType, SlashCommandBuilder } from "discord.js";
import { buildArchiveEmbed, listArchives } from "../../lig/archive.ts";
import type { SlashCommand } from "../types.ts";
import { msg, ui } from "../ui.ts";

export const gecmis: SlashCommand = {
  data: new SlashCommandBuilder()
    .setName("gecmis")
    .setDescription("Onur listesi: geçmiş sezonların şampiyonları ve kralları")
    .setContexts(InteractionContextType.Guild)
    .addIntegerOption((opt) => opt.setName("sezon").setDescription("Sezon numarası (boş: tüm sezonların özeti)").setMinValue(1).setMaxValue(999).setRequired(false))
    .toJSON(),

  async execute(interaction, ctx) {
    const season = interaction.options.getInteger("sezon", false);
    const archives = listArchives(ctx.db, interaction.guildId, season ?? undefined);
    if (archives.length === 0) {
      await interaction.reply(msg.info("Onur listesi", season === null ? "Henüz arşivlenmiş sezon yok (lig bitince yetkili **Ligi Kapat** ile arşivler)." : `${season}. sezon için arşiv yok.`));
      return;
    }
    if (season !== null) {
      await interaction.reply({ embeds: archives.slice(0, 10).map(buildArchiveEmbed) });
      return;
    }
    const lines = archives.map((a) => {
      const gol = a.leaders.goals[0];
      return `**Sezon ${a.seasonNumber} · ${a.leagueName}** — 🏆 ${a.championName ?? "—"}${gol ? ` · ⚽ ${gol.name} (${gol.value})` : ""}`;
    });
    await interaction.reply({ embeds: [ui.info("🏛️ Onur Listesi", [...lines, "", "Ayrıntı için: `/gecmis sezon:<numara>`"].join("\n").slice(0, 4000))] });
  },
};
