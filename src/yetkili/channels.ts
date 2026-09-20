// Bot kanal ayarları kataloğu. Yetkili panelindeki "Kanal Ayarla" formları bu listeyi kullanır (tek yer).
// Bir form en fazla 5 alan alır; bu yüzden ayarlar gruplara bölünür (genel / maç / krallık). Yeni kanal ayarı eklemek: buraya bir satır
// (ve settings.ts'e sütun) ekle; grubun 5'i aşmadığından emin ol.

import { PermissionFlagsBits } from "discord.js";
import type { SettingKey } from "../db/settings.ts";

export type ChannelGroup = "genel" | "mac" | "krallik";

export const CHANNEL_GROUPS: Record<ChannelGroup, { readonly label: string; readonly description: string }> = {
  genel: { label: "Genel kanallar", description: "Yetkili, log, ID, kurallar ve duyuru kanalları" },
  mac: { label: "Maç kanalları", description: "Sonuç onay, sonuçlar, saat ayarlama, günün maçları" },
  krallik: { label: "Krallık kanalları", description: "Krallık (liderler); isteğe bağlı ayrı haftanın oyuncusu / haftanın takımı kanalları" },
};

export interface ChannelSetting {
  readonly key: Extract<
    SettingKey,
    "staffChannelId" | "logChannelId" | "idChannelId" | "resultReviewChannelId" | "resultsChannelId" | "scheduleChannelId" | "dailyMatchesChannelId" | "kingsChannelId" | "rulesChannelId" | "announceChannelId" | "potwChannelId" | "totwChannelId"
  >;
  readonly group: ChannelGroup;
  readonly label: string;
  readonly description: string;
  /** Botun bu kanalda ihtiyaç duyduğu izinler; eksikse uyarı verilir. */
  readonly needs: readonly bigint[];
  /** İsteğe bağlı: formda boş bırakılabilir, kurulum kontrolünde uyarı değil bilgi. */
  readonly optional?: true;
}

const VIEW_SEND_EMBED = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks];
const WITH_FILES = [...VIEW_SEND_EMBED, PermissionFlagsBits.AttachFiles];
const WITH_THREADS = [...WITH_FILES, PermissionFlagsBits.CreatePublicThreads, PermissionFlagsBits.SendMessagesInThreads];

export const CHANNEL_SETTINGS: readonly ChannelSetting[] = [
  { key: "staffChannelId", group: "genel", label: "Yetkili kanalı", description: "Kayıt ve takım başvuruları Onayla/Reddet ile buraya düşer.", needs: WITH_FILES },
  { key: "logChannelId", group: "genel", label: "Log kanalı", description: "Yetkililerin bot üzerindeki her işleminin kaydı.", needs: VIEW_SEND_EMBED },
  { key: "idChannelId", group: "genel", label: "ID kanalı", description: "Onaylanan oyuncuların profil resmi + isim + ID kartları.", needs: WITH_FILES },
  { key: "rulesChannelId", group: "genel", label: "Kurallar kanalı", description: "Bot tarafından güncellenen sabit kural kartı (yetkili paneli → Kural Kartı).", needs: [...VIEW_SEND_EMBED, PermissionFlagsBits.ManageMessages] },
  { key: "announceChannelId", group: "genel", label: "Duyuru kanalı (isteğe bağlı)", description: "Takım adı/logo değişikliği, kapanan takım yerine yeni takım, sezon takımları duyuruları.", needs: WITH_FILES, optional: true },
  { key: "resultReviewChannelId", group: "mac", label: "Maç sonuç onay kanalı", description: "Kaptan sonuç bildirimleri; yetkili onaylar; itiraz konuları burada açılır.", needs: WITH_THREADS },
  { key: "resultsChannelId", group: "mac", label: "Maç sonuçları kanalı", description: "Onaylanan sonuçlar istatistikleriyle burada yayınlanır.", needs: WITH_FILES },
  { key: "scheduleChannelId", group: "mac", label: "Saat ayarlama kanalı", description: "Haftalık Saat Ayarla mesajı; her maç için konu (thread) açılır, teklifler orada.", needs: WITH_THREADS },
  { key: "dailyMatchesChannelId", group: "mac", label: "Günün maçları kanalı", description: "Kesinleşen maç saatleri ve ertelemeler.", needs: VIEW_SEND_EMBED },
  { key: "kingsChannelId", group: "krallik", label: "Krallık kanalı", description: "Her gün fikstürle gol/asist/CS kralları; ayrı kanal yoksa maçın adamı ve haftanın takımı da.", needs: WITH_FILES },
  { key: "potwChannelId", group: "krallik", label: "Haftanın oyuncusu kanalı (isteğe bağlı)", description: "Maçın adamı görseli buraya düşer; boşsa krallık kanalına.", needs: WITH_FILES, optional: true },
  { key: "totwChannelId", group: "krallik", label: "Haftanın takımı kanalı (isteğe bağlı)", description: "Haftanın takımı görseli buraya düşer; boşsa krallık kanalına.", needs: WITH_FILES, optional: true },
];

export function channelSettingsOf(group: ChannelGroup): ChannelSetting[] {
  return CHANNEL_SETTINGS.filter((s) => s.group === group);
}

export function isChannelGroup(raw: string | undefined): raw is ChannelGroup {
  return raw === "genel" || raw === "mac" || raw === "krallik";
}
