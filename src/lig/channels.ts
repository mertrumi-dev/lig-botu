// Lige özel kanal kataloğu (kullanıcı kararı 2026-09-20: her ligin kendi kategorisi/kanalları var — TYL'de Premier Lig, Championship,
// League One ayrı kategoriler). Fikstür ve puan kanalı lig formunda; buradakiler lig kartındaki "Kanallar" formlarıyla ayarlanır.
// Sunucu geneli kalanlar (yetkili, log, ID, kurallar) `src/yetkili/channels.ts`'de.

import { PermissionFlagsBits } from "discord.js";
import type { League, LeagueChannelKey } from "../db/leagues.ts";

export type LeagueChannelGroup = "mac" | "krallik" | "transfer" | "haklar";

export const LEAGUE_CHANNEL_GROUPS: Record<LeagueChannelGroup, { readonly label: string; readonly description: string }> = {
  mac: { label: "Maç kanalları", description: "Sonuç onay, sonuçlar, saat ayarlama, günün maçları, duyuru" },
  krallik: { label: "Krallık kanalları", description: "Krallık; isteğe bağlı ayrı haftanın oyuncusu / haftanın takımı" },
  transfer: { label: "Transfer kanalları", description: "Transfer dönemi mesajı ve transferler; isteğe bağlı ayrı fesih kanalı" },
  haklar: { label: "Hak kanalları", description: "Takımların kalan hükmen ve erteleme hakları (canlı görsel)" },
};

export interface LeagueChannelSetting {
  readonly key: LeagueChannelKey;
  readonly group: LeagueChannelGroup;
  readonly label: string;
  readonly description: string;
  /** Botun bu kanalda ihtiyaç duyduğu izinler; eksikse uyarı verilir. */
  readonly needs: readonly bigint[];
  /** İsteğe bağlı: formda boş bırakılabilir; lig başlatılırken aranmaz. */
  readonly optional?: true;
}

const VIEW_SEND_EMBED = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks];
const WITH_FILES = [...VIEW_SEND_EMBED, PermissionFlagsBits.AttachFiles];
const WITH_THREADS = [...WITH_FILES, PermissionFlagsBits.CreatePublicThreads, PermissionFlagsBits.SendMessagesInThreads];

export const LEAGUE_CHANNEL_SETTINGS: readonly LeagueChannelSetting[] = [
  { key: "resultReviewChannelId", group: "mac", label: "Maç sonuç onay kanalı", description: "Kaptan sonuç bildirimleri; yetkili onaylar; itiraz konuları burada açılır.", needs: WITH_THREADS },
  { key: "resultsChannelId", group: "mac", label: "Maç sonuçları kanalı", description: "Onaylanan sonuçlar istatistikleriyle burada yayınlanır.", needs: WITH_FILES },
  { key: "scheduleChannelId", group: "mac", label: "Saat ayarlama kanalı", description: "Haftalık Saat Ayarla mesajı; her maç için konu (thread) açılır.", needs: WITH_THREADS },
  { key: "dailyMatchesChannelId", group: "mac", label: "Günün maçları kanalı", description: "Kesinleşen maç saatleri ve ertelemeler (görsel kart).", needs: WITH_FILES },
  { key: "announceChannelId", group: "mac", label: "Duyuru kanalı (isteğe bağlı)", description: "Takım adı/logo değişikliği, yerine gelen takım, sezon takımları duyuruları.", needs: WITH_FILES, optional: true },
  { key: "kingsChannelId", group: "krallik", label: "Krallık kanalı", description: "Her gün fikstürle gol/asist/CS kralları; ayrı kanal yoksa maçın adamı ve haftanın takımı da.", needs: WITH_FILES },
  { key: "potwChannelId", group: "krallik", label: "Haftanın oyuncusu kanalı (isteğe bağlı)", description: "Maçın adamı görseli buraya düşer; boşsa krallık kanalına.", needs: WITH_FILES, optional: true },
  { key: "totwChannelId", group: "krallik", label: "Haftanın takımı kanalı (isteğe bağlı)", description: "Haftanın takımı görseli buraya düşer; boşsa krallık kanalına.", needs: WITH_FILES, optional: true },
  { key: "transferChannelId", group: "transfer", label: "Transfer kanalı (isteğe bağlı)", description: "Transfer dönemi mesajı (butonlar) ve transfer talepleri (görsel kart); dönem açmak için gerekir.", needs: WITH_FILES, optional: true },
  { key: "releaseChannelId", group: "transfer", label: "Fesih kanalı (isteğe bağlı)", description: "Fesihler (görsel kart) buraya düşer; boşsa transfer kanalına.", needs: WITH_FILES, optional: true },
  { key: "forfeitRightsChannelId", group: "haklar", label: "Hükmen hakları kanalı (isteğe bağlı)", description: "Her takımın bu devrede kalan hükmen hakkı; hak kullanıldıkça aynı görsel güncellenir.", needs: WITH_FILES, optional: true },
  { key: "postponeRightsChannelId", group: "haklar", label: "Erteleme hakları kanalı (isteğe bağlı)", description: "Her takımın bu devrede kalan erteleme hakkı; hak kullanıldıkça aynı görsel güncellenir.", needs: WITH_FILES, optional: true },
];

export function leagueChannelsOf(group: LeagueChannelGroup): LeagueChannelSetting[] {
  return LEAGUE_CHANNEL_SETTINGS.filter((s) => s.group === group);
}

export function isLeagueChannelGroup(raw: string | undefined): raw is LeagueChannelGroup {
  return raw === "mac" || raw === "krallik" || raw === "transfer" || raw === "haklar";
}

/** Ligin ayarlanmamış zorunlu kanallarının etiketleri (lig başlatılamaz). (saf) */
export function missingLeagueChannels(league: Pick<League, LeagueChannelKey>): string[] {
  return LEAGUE_CHANNEL_SETTINGS.filter((s) => !s.optional && !league[s.key]).map((s) => s.label);
}
