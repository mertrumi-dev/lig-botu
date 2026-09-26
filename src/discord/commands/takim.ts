// /takim — takım profili (Maçkolik düzeni). Herkese açık.
//   /takim             → kendi takımın (bu sezon kadrosunda olduğun takım)
//   /takim ad:<ara>    → takım adıyla arama (otomatik tamamlama; mevcut sezon)

import { AttachmentBuilder, InteractionContextType, SlashCommandBuilder, type AutocompleteInteraction } from "discord.js";
import { existsSync } from "node:fs";
import { findActiveByUser } from "../../db/players.ts";
import { getCurrentSeason } from "../../db/seasons.ts";
import { findActiveByPlayer, findApplicationById } from "../../db/teams.ts";
import { log } from "../../logger.ts";
import { loadTeamProfile, searchTeams } from "../../profil/data.ts";
import { renderTeamProfileImage } from "../../profil/image.ts";
import { buildTeamProfileEmbeds } from "../../profil/view.ts";
import { uploadAbsolutePath } from "../../storage/uploads.ts";
import { logoAttachmentName } from "../../takim/staffMessage.ts";
import type { AppContext, SlashCommand } from "../types.ts";
import { EPHEMERAL, msg } from "../ui.ts";

export async function teamAutocomplete(interaction: AutocompleteInteraction<"cached">, ctx: AppContext): Promise<void> {
  const season = getCurrentSeason(ctx.db, interaction.guildId);
  if (!season) return void (await interaction.respond([]));
  const rows = searchTeams(ctx.db, season.id, interaction.options.getFocused());
  await interaction.respond(rows.map((r) => ({ name: `${r.name}${r.status === "pending" ? " (onay bekliyor)" : ""}`.slice(0, 100), value: String(r.id) })));
}

export const takim: SlashCommand = {
  data: new SlashCommandBuilder()
    .setName("takim")
    .setDescription("Takım profili: puan durumu, maçlar, istatistik, kadro, transfer, tarihçe (Maçkolik düzeni)")
    .setContexts(InteractionContextType.Guild)
    .addStringOption((opt) => opt.setName("ad").setDescription("Takım adı (boş: kendi takımın)").setAutocomplete(true).setRequired(false))
    .toJSON(),

  autocomplete: teamAutocomplete,

  async execute(interaction, ctx) {
    const season = getCurrentSeason(ctx.db, interaction.guildId);
    if (!season) return void (await interaction.reply({ ...msg.error("Henüz sezon yok."), ...EPHEMERAL }));
    const ad = interaction.options.getString("ad", false);
    let teamId: number | null = null;
    if (ad) {
      const asId = Number.parseInt(ad, 10);
      const byId = Number.isInteger(asId) && String(asId) === ad.trim() ? findApplicationById(ctx.db, asId) : null;
      teamId = byId && byId.guildId === interaction.guildId ? byId.id : (searchTeams(ctx.db, season.id, ad, 1)[0]?.id ?? null);
      if (teamId === null) return void (await interaction.reply({ ...msg.error(`"${ad}" ile eşleşen takım bulunamadı.`, "Takım bulunamadı"), ...EPHEMERAL }));
    } else {
      const me = findActiveByUser(ctx.db, interaction.guildId, interaction.user.id);
      const membership = me && me.status === "approved" ? findActiveByPlayer(ctx.db, season.id, me.id) : null;
      if (!membership) return void (await interaction.reply({ ...msg.error("Bu sezon bir takımda değilsin; `/takim ad:` ile takım ara.", "Takım bulunamadı"), ...EPHEMERAL }));
      teamId = membership.application.id;
    }
    await interaction.deferReply();
    const profile = loadTeamProfile(ctx.db, teamId);
    if (!profile) return void (await interaction.editReply(msg.error("Takım bulunamadı.")));
    const logo = uploadAbsolutePath(ctx.config.dataDir, profile.team.logoPath);
    try {
      // Asıl görünüm: Maçkolik düzeninde tek görsel (src/profil/image.ts)
      const png = await renderTeamProfileImage({ profile, logoPath: existsSync(logo) ? logo : null });
      await interaction.editReply({ files: [new AttachmentBuilder(png, { name: `takim-${profile.team.id}.png` })] });
    } catch (err) {
      // Görsel çizilemezse eski yazılı kartlar
      log.error("Takım görseli çizilemedi; yazılı karta düşülüyor", { teamId: profile.team.id, err });
      const name = logoAttachmentName(profile.team);
      const files = existsSync(logo) ? [new AttachmentBuilder(logo, { name })] : [];
      await interaction.editReply({ embeds: buildTeamProfileEmbeds(profile, files.length > 0 ? name : null), files });
    }
  },
};
