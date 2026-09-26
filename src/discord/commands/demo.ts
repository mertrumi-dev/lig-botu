// /demo — demo lig senaryosunun kontrol paneli (yalnızca ana yönetici, kişiye özel).

import { InteractionContextType, PermissionFlagsBits, SlashCommandBuilder } from "discord.js";
import { buildDemoPanel } from "../components/demo.ts";
import { isMainAdmin } from "../permissions.ts";
import type { SlashCommand } from "../types.ts";
import { EPHEMERAL, msg } from "../ui.ts";

export const demo: SlashCommand = {
  data: new SlashCommandBuilder()
    .setName("demo")
    .setDescription("Demo lig senaryosu: örnek takımlar, otomatik akan sezon, Rush/Ranked (ana yönetici)")
    .setContexts(InteractionContextType.Guild)
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .toJSON(),

  async execute(interaction, ctx) {
    if (!isMainAdmin(interaction.member, ctx.db)) {
      return void (await interaction.reply({ ...msg.error("Demo'yu yalnızca ana yönetici yönetebilir.", "Yetki yok"), ...EPHEMERAL }));
    }
    await interaction.reply({ ...buildDemoPanel(ctx, interaction.guildId), ...EPHEMERAL });
  },
};
