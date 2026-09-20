// Sunucu geneli kanal ayarları kataloğu: yetkili, log, ID, kurallar. Yetkili panelindeki "Kanal Ayarla" formu bu listeyi kullanır.
// Maç / krallık / duyuru kanalları lige özeldir (`src/lig/channels.ts`, lig kartı → Kanallar). Bir form en fazla 5 alan alır.

import { PermissionFlagsBits } from "discord.js";
import type { SettingKey } from "../db/settings.ts";

export interface ChannelSetting {
  readonly key: Extract<SettingKey, "staffChannelId" | "logChannelId" | "idChannelId" | "rulesChannelId">;
  readonly label: string;
  readonly description: string;
  /** Botun bu kanalda ihtiyaç duyduğu izinler; eksikse uyarı verilir. */
  readonly needs: readonly bigint[];
}

const VIEW_SEND_EMBED = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks];
const WITH_FILES = [...VIEW_SEND_EMBED, PermissionFlagsBits.AttachFiles];

export const CHANNEL_SETTINGS: readonly ChannelSetting[] = [
  { key: "staffChannelId", label: "Yetkili kanalı", description: "Kayıt ve takım başvuruları Onayla/Reddet ile buraya düşer; hükmen birikimi kartları.", needs: WITH_FILES },
  { key: "logChannelId", label: "Log kanalı", description: "Yetkililerin bot üzerindeki her işleminin kaydı.", needs: VIEW_SEND_EMBED },
  { key: "idChannelId", label: "ID kanalı", description: "Onaylanan oyuncuların profil resmi + isim + ID kartları.", needs: WITH_FILES },
  { key: "rulesChannelId", label: "Kurallar kanalı", description: "Bot tarafından güncellenen sabit kural kartı (yetkili paneli → Kural Kartı).", needs: [...VIEW_SEND_EMBED, PermissionFlagsBits.ManageMessages] },
];
