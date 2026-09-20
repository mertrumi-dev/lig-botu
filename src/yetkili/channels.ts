// Sunucu geneli kanal ayarları kataloğu: genel (yetkili, log, ID, kurallar) ve ELO/Ranked (Rush kuyruk, Ranked lobi, maç konuları,
// sonuçlar+cezalar, liderlik). Yetkili panelindeki "Kanal Ayarla" bu listeyi kullanır; bir form en fazla 5 alan alır.
// Maç / krallık / duyuru / transfer kanalları lige özeldir (`src/lig/channels.ts`, lig kartı → Kanallar).

import { PermissionFlagsBits } from "discord.js";
import type { SettingKey } from "../db/settings.ts";

export type ChannelGroup = "genel" | "elo";

export const CHANNEL_GROUPS: Record<ChannelGroup, { readonly label: string; readonly description: string }> = {
  genel: { label: "Genel kanallar", description: "Yetkili, log, ID ve kurallar kanalları" },
  elo: { label: "ELO / Ranked kanalları", description: "Rush kuyruğu, Ranked lobileri, maç konuları, sonuçlar ve cezalar, liderlik tablosu" },
};

export interface ChannelSetting {
  readonly key: Extract<
    SettingKey,
    "staffChannelId" | "logChannelId" | "idChannelId" | "rulesChannelId" | "eloQueueChannelId" | "rankedChannelId" | "eloMatchChannelId" | "eloResultsChannelId" | "eloLeaderboardChannelId"
  >;
  readonly group: ChannelGroup;
  readonly label: string;
  readonly description: string;
  /** Botun bu kanalda ihtiyaç duyduğu izinler; eksikse uyarı verilir. */
  readonly needs: readonly bigint[];
  /** İsteğe bağlı: formda boş bırakılabilir, kurulum kontrolünde bilgi. */
  readonly optional?: true;
}

const VIEW_SEND_EMBED = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks];
const WITH_FILES = [...VIEW_SEND_EMBED, PermissionFlagsBits.AttachFiles];
const WITH_THREADS = [...WITH_FILES, PermissionFlagsBits.CreatePublicThreads, PermissionFlagsBits.SendMessagesInThreads];

export const CHANNEL_SETTINGS: readonly ChannelSetting[] = [
  { key: "staffChannelId", group: "genel", label: "Yetkili kanalı", description: "Kayıt ve takım başvuruları Onayla/Reddet ile buraya düşer; hükmen birikimi kartları.", needs: WITH_FILES },
  { key: "logChannelId", group: "genel", label: "Log kanalı", description: "Yetkililerin bot üzerindeki her işleminin kaydı.", needs: VIEW_SEND_EMBED },
  { key: "idChannelId", group: "genel", label: "ID kanalı", description: "Onaylanan oyuncuların profil resmi + isim + ID kartları.", needs: WITH_FILES },
  { key: "rulesChannelId", group: "genel", label: "Kurallar kanalı", description: "Bot tarafından güncellenen sabit kural kartı (yetkili paneli → Kural Kartı).", needs: [...VIEW_SEND_EMBED, PermissionFlagsBits.ManageMessages] },
  { key: "eloQueueChannelId", group: "elo", label: "Rush kuyruk kanalı", description: "Butonlu Rush kuyruk mesajı (Kaleci / Hücum olarak gir, çık).", needs: VIEW_SEND_EMBED, optional: true },
  { key: "rankedChannelId", group: "elo", label: "Ranked lobi kanalı", description: "1v1–4v4 lobi paneli ve lobi kartları (kabul, eşleşme ara).", needs: VIEW_SEND_EMBED, optional: true },
  { key: "eloMatchChannelId", group: "elo", label: "ELO maç kanalı", description: "Her maç için konu: takımlar, oda bilgisi, sonuç bildirimi ve onay.", needs: WITH_THREADS, optional: true },
  { key: "eloResultsChannelId", group: "elo", label: "ELO sonuç kanalı", description: "Kesinleşen sonuçlar (SS ile) ve cezalar.", needs: WITH_FILES, optional: true },
  { key: "eloLeaderboardChannelId", group: "elo", label: "ELO liderlik kanalı", description: "Sabit liderlik tablosu mesajı (Rush + Ranked modları).", needs: VIEW_SEND_EMBED, optional: true },
];

export function channelSettingsOf(group: ChannelGroup): ChannelSetting[] {
  return CHANNEL_SETTINGS.filter((s) => s.group === group);
}

export function isChannelGroup(raw: string | undefined): raw is ChannelGroup {
  return raw === "genel" || raw === "elo";
}
