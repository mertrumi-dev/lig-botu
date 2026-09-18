// Bot kanal ayarları kataloğu. Yetkili panelindeki "Kanal Ayarla" formu bu listeyi kullanır (tek yer).
// Yeni kanal ayarı eklemek: buraya bir satır (ve settings.ts'e sütun) ekle; form en fazla 5 alan alır.

import { PermissionFlagsBits } from "discord.js";
import type { SettingKey } from "../db/settings.ts";

export interface ChannelSetting {
  readonly key: Extract<SettingKey, "staffChannelId" | "logChannelId" | "idChannelId" | "resultReviewChannelId" | "resultsChannelId">;
  readonly label: string;
  readonly description: string;
  /** Botun bu kanalda ihtiyaç duyduğu izinler; eksikse uyarı verilir. */
  readonly needs: readonly bigint[];
}

const VIEW_SEND_EMBED = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks];
const WITH_FILES = [...VIEW_SEND_EMBED, PermissionFlagsBits.AttachFiles];

export const CHANNEL_SETTINGS: readonly ChannelSetting[] = [
  { key: "staffChannelId", label: "Yetkili kanalı", description: "Kayıt ve takım başvuruları Onayla/Reddet ile buraya düşer.", needs: WITH_FILES },
  { key: "logChannelId", label: "Log kanalı", description: "Yetkililerin bot üzerindeki her işleminin kaydı.", needs: VIEW_SEND_EMBED },
  { key: "idChannelId", label: "ID kanalı", description: "Onaylanan oyuncuların profil resmi + isim + ID kartları.", needs: WITH_FILES },
  { key: "resultReviewChannelId", label: "Maç sonuç onay kanalı", description: "Kaptanların bildirdiği sonuçlar; kaptanlar + yetkililer görür, yetkili onaylar.", needs: WITH_FILES },
  { key: "resultsChannelId", label: "Maç sonuçları kanalı", description: "Onaylanan sonuçlar istatistikleriyle burada yayınlanır.", needs: WITH_FILES },
];
