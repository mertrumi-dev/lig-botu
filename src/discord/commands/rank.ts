// /rank [oyuncu] — Ranked kartı: ortak puan (ELO = Ranked), seviye, sıra, G-M, seri, son Ranked maçları. Herkese açık.
// ELO maçlarının kartı /elo (puan aynı).

import { InteractionContextType, SlashCommandBuilder } from "discord.js";
import { findActiveByUser } from "../../db/players.ts";
import { profileView } from "../../elo/flow.ts";
import { profilePayload } from "../../elo/images.ts";
import type { SlashCommand } from "../types.ts";
import { EPHEMERAL, msg } from "../ui.ts";

export const rank: SlashCommand = {
  data: new SlashCommandBuilder()
    .setName("rank")
    .setDescription("Ranked kartı: puan, seviye, sıra, son Ranked maçları")
    .setContexts(InteractionContextType.Guild)
    .addUserOption((opt) => opt.setName("oyuncu").setDescription("Discord kişisi (boş: kendin)").setRequired(false))
    .toJSON(),

  async execute(interaction, ctx) {
    const user = interaction.options.getUser("oyuncu", false) ?? interaction.user;
    const p = findActiveByUser(ctx.db, interaction.guildId, user.id);
    if (!p || p.status !== "approved") return void (await interaction.reply({ ...msg.error(`${user} lige kayıtlı (onaylı) bir oyuncu değil.`, "Oyuncu bulunamadı"), ...EPHEMERAL }));
    await interaction.deferReply();
    await interaction.editReply(await profilePayload(ctx, profileView(ctx, "ranked", p.id)));
  },
};
