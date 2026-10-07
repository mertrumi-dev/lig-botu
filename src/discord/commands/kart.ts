// /kart — FIFA tarzı oyuncu kartı (kullanıcı isteği 2026-10-05). Herkese açık; her oyuncu kendi kartını bu komutla oluşturur.
//   /kart                → kendi kartın
//   /kart oyuncu:@kişi   → o kişinin kartı
//   /kart isim:<ara>     → oyun içi isim / ID ile arama (otomatik tamamlama, /profil ile aynı)
// Reytingler bu sezonun onaylı maçlarından her seferinde yeniden hesaplanır (src/kart/rating.ts); fotoğraf Discord avatarıdır.

import { AttachmentBuilder, InteractionContextType, SlashCommandBuilder, type Guild } from "discord.js";
import { findActiveByUser, findById } from "../../db/players.ts";
import { getCurrentSeason } from "../../db/seasons.ts";
import { renderPlayerCardImage } from "../../gorsel/kart.ts";
import { loadPlayerCard } from "../../kart/data.ts";
import { ATTR_KEYS, ATTR_LABELS, CARD_RULE, tierLabel } from "../../kart/rating.ts";
import { POSITIONS } from "../../kayit/positions.ts";
import { log } from "../../logger.ts";
import { searchPlayers } from "../../profil/data.ts";
import { existsSync } from "node:fs";
import { uploadAbsolutePath } from "../../storage/uploads.ts";
import type { SlashCommand } from "../types.ts";
import { EPHEMERAL, msg, ui } from "../ui.ts";
import { playerAutocomplete } from "./profil.ts";

const PHOTO_MAX_BYTES = 4 * 1024 * 1024;

/** Oyuncunun Discord avatarı (sunucu avatarı öncelikli). Üye bulunamaz ya da indirilemezse null → kartta baş harfler. */
async function discordPhoto(guild: Guild, userId: string): Promise<Buffer | null> {
  try {
    const member = await guild.members.fetch(userId);
    const res = await fetch(member.displayAvatarURL({ extension: "png", size: 512, forceStatic: true }), { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    return buf.length > 0 && buf.length <= PHOTO_MAX_BYTES ? buf : null;
  } catch {
    return null;
  }
}

export const kart: SlashCommand = {
  data: new SlashCommandBuilder()
    .setName("kart")
    .setDescription("FIFA tarzı oyuncu kartı: bu sezonki performansa göre reytingler")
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
        return void (await interaction.reply({ ...msg.error(user ? `${user} lig veritabanında yok.` : "Lig veritabanında yoksun. Kart, takım başvurusu ya da transferle veritabanına eklenince oluşur.", "Oyuncu bulunamadı"), ...EPHEMERAL }));
      }
      playerId = p.id;
    }
    await interaction.deferReply();
    const card = loadPlayerCard(ctx.db, playerId, getCurrentSeason(ctx.db, interaction.guildId));
    if (!card) return void (await interaction.editReply(msg.error("Oyuncu bulunamadı.")));
    const logo = card.team ? uploadAbsolutePath(ctx.config.dataDir, card.team.logoPath) : null;
    try {
      const png = await renderPlayerCardImage({
        name: card.player.gameName,
        position: card.player.position,
        overall: card.rating.overall,
        tier: card.rating.tier,
        attrs: card.rating.attrs,
        team: card.team ? { name: card.team.name, logoPath: logo && existsSync(logo) ? logo : null } : null,
        leagueName: card.leagueName,
        seasonNumber: card.seasonNumber,
        photo: await discordPhoto(interaction.guild, card.player.discordUserId),
        summary: card.summary,
      });
      await interaction.editReply({ files: [new AttachmentBuilder(png, { name: `kart-${card.player.id}.png` })] });
    } catch (err) {
      // Görsel çizilemezse kısa yazılı kart
      log.error("Oyuncu kartı çizilemedi; yazılı karta düşülüyor", { playerId: card.player.id, err });
      const attrs = ATTR_KEYS.map((k) => `**${card.rating.attrs[k]}** ${ATTR_LABELS[k]}`).join(" · ");
      const pos = card.player.position ? POSITIONS[card.player.position].short : "—";
      const embed = ui
        .info(`${card.player.gameName} · ${card.rating.overall} ${pos}`, [`${tierLabel(card.rating.tier)} kart`, attrs, "", `-# ${CARD_RULE}`].join("\n"))
        .setFooter({ text: "TYL Lig Botu · Oyuncu kartı" });
      await interaction.editReply({ embeds: [embed] });
    }
  },
};
