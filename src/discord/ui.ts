// Ortak mesaj görünümü. Tüm cevaplar buradan üretilir ki stil tek yerde değişsin.
//   başarı → yeşil, hata → kırmızı, bilgi → mavi, uyarı/bekleyen → sarı

import { EmbedBuilder, MessageFlags } from "discord.js";

export const UI_COLORS = {
  success: 0x57f287,
  error: 0xed4245,
  info: 0x5865f2,
  warning: 0xfee75c,
  neutral: 0x99aab5,
} as const;

const FOOTER = "TYL Lig Botu";

export const EPHEMERAL = { flags: MessageFlags.Ephemeral } as const;

function base(color: number, title: string, description?: string): EmbedBuilder {
  const embed = new EmbedBuilder().setColor(color).setTitle(title).setFooter({ text: FOOTER }).setTimestamp();
  if (description) embed.setDescription(description);
  return embed;
}

export const ui = {
  success: (title: string, description?: string) => base(UI_COLORS.success, `✅ ${title}`, description),
  error: (title: string, description?: string) => base(UI_COLORS.error, `❌ ${title}`, description),
  info: (title: string, description?: string) => base(UI_COLORS.info, title, description),
  warning: (title: string, description?: string) => base(UI_COLORS.warning, `⚠️ ${title}`, description),
};

/** Kısa yardımcılar: reply/editReply/followUp'a doğrudan verilebilir. */
export const msg = {
  success: (title: string, description?: string) => ({ embeds: [ui.success(title, description)] }),
  error: (description: string, title = "İşlem yapılamadı") => ({ embeds: [ui.error(title, description)] }),
  info: (title: string, description?: string) => ({ embeds: [ui.info(title, description)] }),
  warning: (title: string, description?: string) => ({ embeds: [ui.warning(title, description)] }),
};

/** Uyarı listesi varsa embed'e "Uyarılar" alanı ekler. */
export function withWarnings(embed: EmbedBuilder, warnings: readonly string[]): EmbedBuilder {
  if (warnings.length > 0) {
    embed.addFields({ name: "Uyarılar", value: warnings.map((w) => `⚠️ ${w}`).join("\n") });
    embed.setColor(UI_COLORS.warning);
  }
  return embed;
}
