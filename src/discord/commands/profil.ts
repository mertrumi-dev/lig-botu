// /profil — oyuncu profili (Maçkolik düzeni). Herkese açık.
//   /profil                → kendi profilin
//   /profil oyuncu:@kişi   → o kişinin profili
//   /profil isim:<ara>     → oyun içi isim / ID ile arama (otomatik tamamlama)

import { AttachmentBuilder, InteractionContextType, SlashCommandBuilder, type AutocompleteInteraction } from "discord.js";
import { existsSync } from "node:fs";
import { findActiveByUser, findById } from "../../db/players.ts";
import { getCurrentSeason } from "../../db/seasons.ts";
import { loadPlayerProfile, searchPlayers } from "../../profil/data.ts";
import { buildPlayerProfileEmbeds } from "../../profil/view.ts";
import { uploadAbsolutePath } from "../../storage/uploads.ts";
import type { AppContext, SlashCommand } from "../types.ts";
import { EPHEMERAL, msg } from "../ui.ts";

export async function playerAutocomplete(interaction: AutocompleteInteraction<"cached">, ctx: AppContext): Promise<void> {
  const q = interaction.options.getFocused();
  const rows = searchPlayers(ctx.db, interaction.guildId, q);
  await interaction.respond(rows.map((r) => ({ name: `${r.gameName}${r.gameId}${r.teamName ? ` — ${r.teamName}` : ""}`.slice(0, 100), value: String(r.id) })));
}

export const profil: SlashCommand = {
  data: new SlashCommandBuilder()
    .setName("profil")
    .setDescription("Oyuncu profili: istatistikler, maçlar, transferler, kariyer (Maçkolik düzeni)")
    .setContexts(InteractionContextType.Guild)
    .addUserOption((opt) => opt.setName("oyuncu").setDescription("Discord kişisi (boş: kendin)").setRequired(false))
    .addStringOption((opt) => opt.setName("isim").setDescription("Oyun içi isim ya da #ID ile ara").setAutocomplete(true).setRequired(false))
    .toJSON(),

  autocomplete: playerAutocomplete,

  async execute(interaction, ctx) {
    const user = interaction.options.getUser("oyuncu", false);
    const isim = interaction.options.getString("isim", false);
    let playerId: number | null = null;
    if (isim) {
      const asId = Number.parseInt(isim, 10);
      if (Number.isInteger(asId) && String(asId) === isim.trim()) playerId = findById(ctx.db, asId)?.id ?? null;
      else playerId = searchPlayers(ctx.db, interaction.guildId, isim, 1)[0]?.id ?? null;
      if (playerId === null) return void (await interaction.reply({ ...msg.error(`"${isim}" ile eşleşen kayıtlı oyuncu bulunamadı.`, "Oyuncu bulunamadı"), ...EPHEMERAL }));
    } else {
      const p = findActiveByUser(ctx.db, interaction.guildId, (user ?? interaction.user).id);
      if (!p || p.status !== "approved") {
        return void (await interaction.reply({ ...msg.error(user ? `${user} lige kayıtlı (onaylı) bir oyuncu değil.` : "Lige kayıtlı (onaylı) bir oyuncu değilsin.", "Oyuncu bulunamadı"), ...EPHEMERAL }));
      }
      playerId = p.id;
    }
    await interaction.deferReply();
    const profile = loadPlayerProfile(ctx.db, playerId, getCurrentSeason(ctx.db, interaction.guildId));
    if (!profile) return void (await interaction.editReply(msg.error("Oyuncu bulunamadı.")));
    const avatar = uploadAbsolutePath(ctx.config.dataDir, profile.player.avatarPath);
    const name = `profil-${profile.player.id}.${avatar.split(".").pop() ?? "png"}`;
    const files = existsSync(avatar) ? [new AttachmentBuilder(avatar, { name })] : [];
    await interaction.editReply({ embeds: buildPlayerProfileEmbeds(profile, files.length > 0 ? name : null), files });
  },
};
