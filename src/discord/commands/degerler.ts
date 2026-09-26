// /degerler — sezonun en değerli oyuncuları (Transfermarkt usulü piyasa değeri sıralaması). Herkese açık.

import { InteractionContextType, SlashCommandBuilder } from "discord.js";
import { getCurrentSeason } from "../../db/seasons.ts";
import { VALUE_RULE, formatValue } from "../../deger/value.ts";
import { POSITIONS } from "../../kayit/positions.ts";
import { seasonValueRanking } from "../../profil/data.ts";
import type { SlashCommand } from "../types.ts";
import { EPHEMERAL, msg, ui } from "../ui.ts";

export const degerler: SlashCommand = {
  data: new SlashCommandBuilder()
    .setName("degerler")
    .setDescription("Sezonun en değerli oyuncuları (istatistik bazlı piyasa değeri, M €)")
    .setContexts(InteractionContextType.Guild)
    .toJSON(),

  async execute(interaction, ctx) {
    const season = getCurrentSeason(ctx.db, interaction.guildId);
    if (!season) return void (await interaction.reply({ ...msg.error("Henüz sezon yok."), ...EPHEMERAL }));
    await interaction.deferReply();
    const rows = seasonValueRanking(ctx.db, interaction.guildId, season, 25);
    const medal = (i: number) => (i === 0 ? "🥇" : i === 1 ? "🥈" : i === 2 ? "🥉" : `${i + 1}.`);
    const lines = rows.map((r, i) => `${medal(i)} **${r.gameName}**${r.gameId} · ${r.teamName}${r.position ? ` · ${POSITIONS[r.position].short}` : ""} — **${formatValue(r.value)}**`);
    const total = rows.reduce((s, r) => s + r.value, 0);
    const embed = ui
      .info(`💶 ${season.number}. Sezon — En Değerli Oyuncular`, [lines.length > 0 ? lines.join("\n").slice(0, 3600) : "Bu sezon takımı olan oyuncu yok.", "", `-# ${VALUE_RULE}`].join("\n"))
      .setFooter({ text: `TYL Lig Botu · İlk ${rows.length} · toplam ${formatValue(total)}` });
    await interaction.editReply({ embeds: [embed] });
  },
};
