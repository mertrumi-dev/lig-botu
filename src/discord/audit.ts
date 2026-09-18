// Denetim kaydı: yetkililerin bot üzerindeki her işlemi log kanalına kart olarak düşer.
// Kanal ayarlı değilse veya yazılamıyorsa işlem yine tamamlanmış sayılır; yalnızca dosya loguna uyarı yazılır.
// Durum gösteren komutlar (/durum, /basvuru durum, /ayar goster) buraya girmez; yalnızca bir şeyi değiştiren işlemler.

import { EmbedBuilder, userMention, type Guild } from "discord.js";
import { getGuildSettings } from "../db/settings.ts";
import { log } from "../logger.ts";
import type { AppContext } from "./types.ts";
import { UI_COLORS } from "./ui.ts";

export interface AuditEntry {
  /** Kısa başlık: "Kayıt onaylandı" */
  readonly action: string;
  /** İşlemi yapan yetkili (Discord kullanıcı ID) */
  readonly actorId: string;
  /** Ayrıntı satırları: hedef, önce → sonra, uyarılar */
  readonly lines?: readonly string[];
  readonly kind?: "success" | "error" | "info" | "warning";
}

const FOOTER = "TPL Lig Botu · Denetim";
const DESCRIPTION_MAX = 4096;

export async function audit(ctx: AppContext, guild: Guild, entry: AuditEntry): Promise<void> {
  const { logChannelId } = getGuildSettings(ctx.db, guild.id);
  if (!logChannelId) return;

  try {
    const channel = await guild.channels.fetch(logChannelId);
    if (!channel || !channel.isTextBased() || !channel.isSendable()) {
      log.warn("Log kanalı bulunamadı veya yazılabilir değil", { channelId: logChannelId, action: entry.action });
      return;
    }
    const description = [`**Yetkili:** ${userMention(entry.actorId)}`, ...(entry.lines ?? [])].join("\n").slice(0, DESCRIPTION_MAX);
    const embed = new EmbedBuilder()
      .setColor(UI_COLORS[entry.kind ?? "info"])
      .setTitle(`📝 ${entry.action}`)
      .setDescription(description)
      .setFooter({ text: FOOTER })
      .setTimestamp();
    await channel.send({ embeds: [embed] });
  } catch (err) {
    log.warn("Denetim kaydı log kanalına yazılamadı", { err, channelId: logChannelId, action: entry.action });
  }
}
