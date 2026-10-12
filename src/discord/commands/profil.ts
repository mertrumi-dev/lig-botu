// /profil — oyuncu profili (Maçkolik düzeni). Herkese açık.
//   /profil                → kendi profilin
//   /profil oyuncu:@kişi   → o kişinin profili
//   /profil isim:<ara>     → oyun içi isim / ID ile arama (otomatik tamamlama)

import { InteractionContextType, SlashCommandBuilder, type AutocompleteInteraction } from "discord.js";
import { findActiveByUser, findById } from "../../db/players.ts";
import { getCurrentSeason } from "../../db/seasons.ts";
import { searchPlayers } from "../../profil/data.ts";
import { playerProfilePayload } from "../../profil/payload.ts";
import type { AppContext, SlashCommand } from "../types.ts";
import { discordPhoto } from "../avatar.ts";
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
        return void (await interaction.reply({ ...msg.error(user ? `${user} lig veritabanında yok.` : "Lig veritabanında yoksun. Oyuncular takım başvurusu ya da transferle eklenir.", "Oyuncu bulunamadı"), ...EPHEMERAL }));
      }
      playerId = p.id;
    }
    await interaction.deferReply();
    const discordUserId = findById(ctx.db, playerId)?.discordUserId;
    const photo = discordUserId ? await discordPhoto(interaction.guild, discordUserId) : null;
    const payload = await playerProfilePayload(ctx.db, ctx.config.dataDir, playerId, getCurrentSeason(ctx.db, interaction.guildId), photo);
    if (!payload) return void (await interaction.editReply(msg.error("Oyuncu bulunamadı.")));
    await interaction.editReply(payload);
  },
};
