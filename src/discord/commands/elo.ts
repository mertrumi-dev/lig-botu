// /elo [oyuncu] — ELO kartı: Rush ve Ranked (1v1–4v4) puanları, seviye, sıra, G-M, seri, son maçlar. Herkese açık.

import { InteractionContextType, SlashCommandBuilder } from "discord.js";
import { ALL_MODES, banUntil, getRating, matchesToday, rankOf, recentMatchesOf } from "../../db/elo.ts";
import { findActiveByUser } from "../../db/players.ts";
import { playerLite } from "../../elo/flow.ts";
import { buildEloProfile } from "../../elo/view.ts";
import type { SlashCommand } from "../types.ts";
import { EPHEMERAL, msg } from "../ui.ts";

export const elo: SlashCommand = {
  data: new SlashCommandBuilder()
    .setName("elo")
    .setDescription("ELO kartı: Rush ve Ranked puanların, seviye, sıra, son maçlar")
    .setContexts(InteractionContextType.Guild)
    .addUserOption((opt) => opt.setName("oyuncu").setDescription("Discord kişisi (boş: kendin)").setRequired(false))
    .toJSON(),

  async execute(interaction, ctx) {
    const user = interaction.options.getUser("oyuncu", false) ?? interaction.user;
    const p = findActiveByUser(ctx.db, interaction.guildId, user.id);
    if (!p || p.status !== "approved") return void (await interaction.reply({ ...msg.error(`${user} lige kayıtlı (onaylı) bir oyuncu değil.`, "Oyuncu bulunamadı"), ...EPHEMERAL }));
    const ratings = ALL_MODES.map((mode) => ({ ...getRating(ctx.db, p.id, mode), rank: rankOf(ctx.db, p.id, mode) }));
    await interaction.reply(
      buildEloProfile({
        player: playerLite(ctx, p.id, "rush"),
        ratings,
        recent: recentMatchesOf(ctx.db, p.id, 5).map((r) => ({ match: r, team: r.team, delta: r.delta })),
        banUntil: banUntil(ctx.db, p.id),
        today: matchesToday(ctx.db, p.id),
      }),
    );
  },
};
