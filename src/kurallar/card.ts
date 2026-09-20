// Kural kartı: tüm süreler, haklar ve kurallar tek sabit mesajda. Sayılar kodun sabitlerinden gelir; kural değişince kart
// "Kural Kartı" butonuyla yenilenir (kurallar kanalında aynı mesaj düzenlenir).

import { EmbedBuilder, type Guild } from "discord.js";
import { getGuildSettings, setGuildSetting } from "../db/settings.ts";
import type { AppContext } from "../discord/types.ts";
import { UI_COLORS } from "../discord/ui.ts";
import { FORFEIT_ALERT_PER_HALF, FORFEIT_ALERT_PER_SEASON } from "../lig/forfeits.ts";
import { TIEBREAK_NOTE } from "../lig/standings.ts";
import { FORFEIT_RIGHTS_PER_HALF, FORFEIT_SCORE, POSTPONE_RIGHTS_PER_HALF } from "../lig/validation.ts";
import { log } from "../logger.ts";
import { DISPUTE_EVIDENCE_MAX } from "../mac/dispute.ts";
import { SCREENSHOTS_REQUIRED } from "../mac/validation.ts";
import { INTERRUPTION_RULE } from "../mac/view.ts";
import { DEADLINE_HOUR_TR, EXTEND_BY_MS, EXTEND_WITHIN_MS, NOSHOW_WAIT_MS, POSTPONE_REQUEST_TTL_MS, PROPOSALS_PER_TEAM } from "../saat/time.ts";

const min = (ms: number) => Math.round(ms / 60_000);

export function buildRulesEmbeds(): EmbedBuilder[] {
  const takvim = new EmbedBuilder()
    .setColor(UI_COLORS.info)
    .setTitle("📜 TPL Kural Kartı — Takvim ve Saat Ayarlama")
    .setDescription(
      [
        "**Takvim:** 1 hafta = 1 gün. Her gün **02:00** (TR) sıradaki haftanın fikstürü, puan tablosu ve krallık görselleri atılır.",
        `**Saat ayarlama:** fikstür atılınca her maç için bir konu açılır. Kaptanlar (C1/C2) **20:00–02:00** arası saat teklif eder; teklif gönderen, rakip cevap verene kadar bekler. Takım başına **${PROPOSALS_PER_TEAM} teklif**; ikisi de biterse ilk tekliflerin ortası yazılır.`,
        `**Süre:** o günün **${DEADLINE_HOUR_TR}:00**'si; ilk teklif son ${min(EXTEND_WITHIN_MS)} dakikada gelirse +${min(EXTEND_BY_MS)} dk. Sürede: tek taraf teklif verdiyse cevapsız taraf **hükmen** (${FORFEIT_SCORE}-0); iki taraf da verdiyse ortası; kimse vermediyse maç 02:00'de bildirilmemiş sayılır.`,
        `**Rakip gelmedi:** kesin saatten **${min(NOSHOW_WAIT_MS)} dk** sonra, oda ekran görüntüsüyle "Rakip Gelmedi" açılır; rakip "Geldik / İtiraz" diyebilir; yetkili karar verir → onayda ${FORFEIT_SCORE}-0 hükmen (hak düşmez).`,
        `**Erteleme:** Ertele → rakibe sorulur. Kabul ederse **karşılıklı** (kimsenin hakkı düşmez); reddeder ya da ${min(POSTPONE_REQUEST_TTL_MS)} dk cevap vermezse tek taraflı (hak düşer). Ertelenen maç sıradaki haftada oynanır, tekrar ertelenemez; son haftada erteleme yok.`,
        `**Haklar (devre başına):** ${FORFEIT_RIGHTS_PER_HALF} hükmen, ${POSTPONE_RIGHTS_PER_HALF} erteleme. Cevapsızlık ve "rakip gelmedi" hükmenleri hak saymaz. Bir devrede ${FORFEIT_ALERT_PER_HALF}, sezonda ${FORFEIT_ALERT_PER_SEASON} hükmen/bildirmeme birikirse yetkili takımı kapatabilir; kapatılan takımın kaptanları sonraki sezon kaptan olamaz.`,
        "-# Yalnızca bot içindeki (konu/kanal) anlaşmalar geçerlidir; DM'deki anlaşma kanıt sayılmaz.",
      ].join("\n\n"),
    );
  const sonuc = new EmbedBuilder()
    .setColor(UI_COLORS.success)
    .setTitle("📜 TPL Kural Kartı — Sonuç, İtiraz ve Sıralama")
    .setDescription(
      [
        `**Sonuç bildirimi:** maç bitince kaptan skoru + **${SCREENSHOTS_REQUIRED} yarının ekran görüntüsünü** bildirir (kopma durumunu seçer). Rakip kaptan **Skoru Onayla / Skor Yanlış** der; iki kaptan oyuncu gol/asist/CS girer; yetkili onaylar → sonuç kanalı. **01:59**'a kadar bildirilmeyen maç 0-0 ve **puansız** biter.`,
        `**Kopma:** ${INTERRUPTION_RULE}`,
        `**İtiraz:** onaylı sonuca, haftası kapanana (02:00) kadar kaptan **İtiraz Et** ile 1-${DISPUTE_EVIDENCE_MAX} kanıtla başvurur; itiraz konusu açılır, yetkili kabul (onay geri alınır, skor düzeltilir) ya da reddeder. Karar kesindir.`,
        `**Puan:** galibiyet 3, beraberlik 1. ${TIEBREAK_NOTE}.`,
        "**Krallık:** her gün gol/asist/CS kralı (sezon), maçın adamı (haftanın en çok gol+asist+CS yapanı) ve haftanın takımı (mevki başına 2) krallık kanalına düşer; yalnızca onaylı sonuçlar sayılır.",
        "**Kimlik:** oyun içi isim ve #ID kayıttakiyle aynı olmalı; sezonda **1 kez** isim/ID değişikliği talep edilebilir (yetkili onaylı). Kayıtsız/kadro dışı oyuncu oynatmak itiraz konusudur.",
        "**Kaptan görevleri:** saat ayarlamayı yürütmek, sonucu süresinde bildirmek, istatistikleri girmek, rakip teyidini yapmak.",
      ].join("\n\n"),
    )
    .setFooter({ text: "TPL Lig Botu · Kural kartı bot tarafından üretilir; sayılar botun kurallarıyla aynıdır." })
    .setTimestamp();
  return [takvim, sonuc];
}

/** Kurallar kanalına kartı atar ya da mevcut mesajı düzenler; sabitlemeyi dener. Uyarı metni döner (null → tamam). */
export async function upsertRulesCard(ctx: AppContext, guild: Guild): Promise<string | null> {
  const settings = getGuildSettings(ctx.db, guild.id);
  if (!settings.rulesChannelId) return "Kurallar kanalı ayarlı değil (Kanal Ayarla → Genel kanallar).";
  try {
    const channel = await guild.channels.fetch(settings.rulesChannelId);
    if (!channel || !channel.isTextBased() || !channel.isSendable()) return "Kurallar kanalı bulunamadı ya da bot yazamıyor.";
    const embeds = buildRulesEmbeds();
    if (settings.rulesMessageId) {
      const existing = await channel.messages.fetch(settings.rulesMessageId).catch(() => null);
      if (existing) {
        await existing.edit({ embeds });
        return null;
      }
    }
    const sent = await channel.send({ embeds });
    setGuildSetting(ctx.db, guild.id, "rulesMessageId", sent.id);
    await sent.pin().catch((err: unknown) => log.warn("Kural kartı sabitlenemedi (Mesajları Yönet izni?)", { err }));
    return null;
  } catch (err) {
    log.error("Kural kartı gönderilemedi", { err });
    return "Kural kartı gönderilemedi; kanal izinlerini kontrol edin.";
  }
}
