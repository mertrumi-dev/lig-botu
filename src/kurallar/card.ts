// Kural kartı: tüm süreler, haklar ve kurallar tek sabit mesajda. Sayılar kodun sabitlerinden gelir; kural değişince kart
// "Kural Kartı" butonuyla yenilenir (kurallar kanalında aynı mesaj düzenlenir).
// Oyun kuralları ve disiplin maddeleri TPL kural kitabından (lig kuralları kanalı, 2026-09-20); bot bunları uygulamaz, yetkili uygular.
// Discord sınırı: bir mesajdaki tüm embed'ler toplam 6000 karakter (testte kontrol edilir).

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
import { VALUE_RULE } from "../deger/value.ts";
import { DAILY_MATCH_LIMIT, K_FACTOR, K_PLACEMENT, LOBBY_WAIT_MIN, PLACEMENT_MATCHES, REPORT_AUTO_FINAL_MS, RUSH_GOALKEEPERS, RUSH_SIZE, START_RATING } from "../elo/rating.ts";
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
        `**Piyasa değeri (M €):** ${VALUE_RULE} \`/profil\`, \`/takim\`, \`/degerler\`.`,
        `**ELO (Rush):** kuyruk ${RUSH_SIZE} kişi (tam ${RUSH_GOALKEEPERS} kaleci), bot dengeli takım kurar. Oda **TPL RUSH** / şifre **TPL**; lobi en fazla ${LOBBY_WAIT_MIN} dk; 7 dk tek yarı, beraberlikte altın gol. Skor **SS** ile bildirilir; rakipten 2 onay ya da ${min(REPORT_AUTO_FINAL_MS)} dk itirazsız → kesinleşir. Herkes ${START_RATING} puan, K=${K_FACTOR} (ilk ${PLACEMENT_MATCHES} maç ${K_PLACEMENT}), günlük ${DAILY_MATCH_LIMIT} maç. Odadan çıkan, gelmeyen, sabote eden: −50 puan, 1-2 gün yasak. \`/elo\`.`,
        `**Ranked (ayrı sistem):** 1v1–4v4 lobi kur, herkes kabul edince eşleşme ara; en yakın puanlı lobiyle eşleşir (aralık bekledikçe genişler). Her modun kendi puanı ve seviyesi; maç, sonuç ve liderlik ayrı kanallarda; oda ve onay kuralları Rush ile aynı. \`/rank\`.`,
        "**Kimlik:** oyun içi isim ve #ID kayıttakiyle aynı olmalı; sezonda **1 kez** isim/ID değişikliği talep edilebilir. Kayıtsız/kadro dışı oyuncu oynatmak itiraz konusudur.",
        "**Kaptan görevleri:** saat ayarlama, sonucu süresinde bildirme, istatistik girme, rakip teyidi.",
      ].join("\n\n"),
    )
    .setFooter({ text: "TPL Lig Botu · Kural kartı bot tarafından üretilir; sayılar botun kurallarıyla aynıdır." });
  const oyun = new EmbedBuilder()
    .setColor(UI_COLORS.warning)
    .setTitle("📜 TPL Kural Kartı — Oyun Kuralları")
    .setDescription(
      [
        "**Maç:** 4v4 sahası, 2 devre **7+7 dk**; devre arası ve duraklatma **2 dk**; her yarıda takım başına toplam **3 P**. Odada takım başına en fazla 7 oyuncu; iki takım kaptanının da hakem yetkisi olur (odayı tarafsız hakem kurduysa taraflara hakemlik verilmez).",
        "**Kadro:** takım listesinde olmayan (kaçak) oyuncu oynatan takım **3-0 hükmen** kaybeder; kaçak oyuncu ve kaptanı disiplin cezası alır. Rakip 3 kişiyse maç oynanır; 3'ün altına düşerse maçın bitmesi beklenir ve skor ekran görüntüsü alınır. Rakip 3 kişiyle oynuyorsa en fazla **5 gol** sayılır. Bir takım 2 kişi kalırsa otomatik P (2 dk).",
        "**Oda düzeni:** sabote eden / rahatsızlık veren oyuncu önce uyarılır, sürerse odadan çıkarılabilir. \"4 kuralı\"nı ihlal eden oyuncuya kaptanlar kırmızı kart verebilir; yanlış kırmızı kart veren taraf hükmen mağlup sayılır. Fair-play zorunlu değildir; zorla yaptırılırsa taraf hükmen mağlup. FP dışı hareketle atılan gol geçersiz sayılabilir.",
        "**Kanıt:** her iki yarının ekran görüntüsü zorunludur (sonuç formu ister). **KK** (kendi kalesine) golleri video paylaşılmadıkça geçersiz sayılabilir (yetkili kararı; Skoru Düzelt). Dini/ailevi hakarette ekran görüntüsü alınıp yetkiliye iletilir.",
        "**Diğer:** Türk olmayan takımlarla ilk yarı rakibin inisiyatifiyle EU, ikinci yarı TR sunucusunda oynanır. Bir sorun olursa **İtiraz Et** ya da yetkiliye ulaş.",
      ].join("\n\n"),
    );
  const disiplin = new EmbedBuilder()
    .setColor(UI_COLORS.error)
    .setTitle("📜 TPL Kural Kartı — Disiplin (yetkili uygular)")
    .setDescription(
      [
        "Cezalar mevcut sezon programından **maç/sezon men** olarak verilir:",
        "• Alaycı ifade: 1 maç · Tarafa hakaret/küfür: 1-2 maç · Değerlere hakaret: 2-3 maç · Dinî/millî değerlere hakaret: 6 maç",
        "• Maç odasını sabote etme/girişimi: 2-6 maç · Belirtilmemiş ID ile oynamak: 5 maç",
        "• Takım kapatmak: mevcut + sonraki sezon (2 sezon) · Takımında olmayan oyuncuyu oynatmak (kaptana): 1 sezon · Takımda olmadan oynamak: 1 sezon",
        "• Maç bitmeden odayı resetlemek: 1 sezon · Fesih/ZF olmadan takımdan ayrılmak: 1 sezon · Fake (onaysız) hesapla oynamak: 1 sezon",
        "-# TPL Yönetim Kurulu bu maddeleri düzenleme ve değiştirme hakkını saklı tutar.",
      ].join("\n"),
    )
    .setFooter({ text: "TPL Lig Botu · Oyun kuralları ve disiplin: TPL kural kitabı" })
    .setTimestamp();
  return [takvim, sonuc, oyun, disiplin];
}

/** Discord: bir mesajdaki embed'lerin toplam metni 6000 karakteri aşamaz. */
export const EMBEDS_TOTAL_MAX = 6000;

/** Embed'lerin Discord'un saydığı metin uzunluğu (başlık + açıklama + alanlar + altbilgi). (saf) */
export function embedsLength(embeds: readonly EmbedBuilder[]): number {
  return embeds.reduce((sum, e) => {
    const d = e.toJSON();
    return sum + (d.title?.length ?? 0) + (d.description?.length ?? 0) + (d.footer?.text.length ?? 0) + (d.fields ?? []).reduce((s, f) => s + f.name.length + f.value.length, 0);
  }, 0);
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
