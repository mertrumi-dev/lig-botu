// ID kanalı kartı: onaylanan oyuncunun profil resmi, oyun içi ismi, oyun ID'si ve Discord hesabı.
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

export function buildIdCardEmbed(player: Player): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(UI_COLORS.success)
    .setTitle(`🪪 ${player.gameName}`)
    .addFields(
      { name: "Oyun ID", value: `\`${player.gameId}\``, inline: true },
      { name: "Mevki", value: positionLabel(player.position), inline: true },
      { name: "Discord", value: userMention(player.discordUserId), inline: true },
    )
    .setImage(`attachment://${avatarAttachmentName(player)}`)
    .setFooter({ text: "TPL Lig Botu" });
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
    const embed = buildIdCardEmbed(player);

    if (player.idLogMessageId) {
      const existing = await channel.messages.fetch(player.idLogMessageId).catch(() => null);
      if (existing) {
        // Resim mesajda zaten ekli; yalnızca embed yenilenir.
        await existing.edit({ embeds: [embed] });
        return null;
      }
      log.warn("ID kartı bulunamadı (silinmiş olabilir); yeniden gönderiliyor", { playerId: player.id });
    }

    const file = new AttachmentBuilder(uploadAbsolutePath(ctx.config.dataDir, player.avatarPath), {
      name: avatarAttachmentName(player),
    });
    const message = await channel.send({ embeds: [embed], files: [file] });
    setIdLogMessageId(ctx.db, player.id, message.id);
    return null;
  } catch (err) {
    log.error("ID kanalına kart gönderilemedi", { err, playerId: player.id, channelId: settings.idChannelId });
    return "ID kanalına oyuncu kartı gönderilemedi (kanal izinleri?). Bilgiler kayıtta; kanalı kontrol edin.";
  }
}
