// ID kanalı kartı: oyuncunun ekran görüntüsü (yoksa Discord avatarı), oyun içi ismi, oyun ID'si ve Discord hesabı.
// Onayda gönderilir; yetkili isim/ID güncellediğinde aynı kart düzenlenir (kart silinmişse yeniden gönderilir).

import { AttachmentBuilder, EmbedBuilder, userMention, type Guild } from "discord.js";
import { setIdLogMessageId, type Player } from "../db/players.ts";
import type { GuildSettings } from "../db/settings.ts";
import type { AppContext } from "../discord/types.ts";
import { UI_COLORS } from "../discord/ui.ts";
import { log } from "../logger.ts";
import { uploadAbsolutePath } from "../storage/uploads.ts";
import { positionLabel } from "./positions.ts";
import { avatarAttachmentName } from "./staffMessage.ts";

/**
 * avatarUrl: ekran görüntüsü olmayan oyuncuda (başvuru/transferle eklenen, 2026-10-07) Discord avatarı gösterilir.
 * Ekran görüntüsü varsa mesaja dosya olarak eklenir ve oradan gösterilir.
 */
export function buildIdCardEmbed(player: Player, avatarUrl: string | null = null): EmbedBuilder {
  const embed = new EmbedBuilder()
    .setColor(UI_COLORS.success)
    .setTitle(`🪪 ${player.gameName}`)
    .addFields(
      { name: "Oyun ID", value: `\`${player.gameId}\``, inline: true },
      { name: "Mevki", value: positionLabel(player.position), inline: true },
      { name: "Discord", value: userMention(player.discordUserId), inline: true },
    )
    .setFooter({ text: "TYL Lig Botu" });
  if (player.avatarPath) embed.setImage(`attachment://${avatarAttachmentName(player)}`);
  else if (avatarUrl) embed.setThumbnail(avatarUrl);
  return embed;
}

/** Kartı ID kanalına gönderir; kart zaten varsa günceller. Kanal ayarlı değilse ya da başarısızsa uyarı metni döner. */
export async function upsertIdCard(guild: Guild, ctx: AppContext, settings: GuildSettings, player: Player): Promise<string | null> {
  if (!settings.idChannelId) return "ID kanalı ayarlı değil (yetkili paneli → Kanal Ayarla); oyuncu kartı gönderilmedi.";
  try {
    const channel = await guild.channels.fetch(settings.idChannelId);
    if (!channel || !channel.isTextBased() || !channel.isSendable()) {
      log.error("ID kanalı bulunamadı veya yazılabilir değil", { channelId: settings.idChannelId });
      return "ID kanalı bulunamadı veya yazılabilir değil; oyuncu kartı gönderilmedi.";
    }
    const user = player.avatarPath ? null : await guild.client.users.fetch(player.discordUserId).catch(() => null);
    const embed = buildIdCardEmbed(player, user?.displayAvatarURL({ size: 256 }) ?? null);

    if (player.idLogMessageId) {
      const existing = await channel.messages.fetch(player.idLogMessageId).catch(() => null);
      if (existing) {
        // Resim mesajda zaten ekli; yalnızca embed yenilenir.
        await existing.edit({ embeds: [embed] });
        return null;
      }
      log.warn("ID kartı bulunamadı (silinmiş olabilir); yeniden gönderiliyor", { playerId: player.id });
    }

    const files = player.avatarPath
      ? [new AttachmentBuilder(uploadAbsolutePath(ctx.config.dataDir, player.avatarPath), { name: avatarAttachmentName(player) })]
      : [];
    const message = await channel.send({ embeds: [embed], files });
    setIdLogMessageId(ctx.db, player.id, message.id);
    return null;
  } catch (err) {
    log.error("ID kanalına kart gönderilemedi", { err, playerId: player.id, channelId: settings.idChannelId });
    return "ID kanalına oyuncu kartı gönderilemedi (kanal izinleri?). Bilgiler kayıtta; kanalı kontrol edin.";
  }
}
