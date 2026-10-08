// Kural kartı: tüm süreler, haklar ve kurallar kurallar kanalında sabit mesajlar olarak. Sayılar kodun sabitlerinden gelir; kural
// değişince kart "Kural Kartı" butonuyla yenilenir (eski mesajlar silinir, kart baştan atılır).
// Oyun kuralları ve disiplin maddeleri lig kural kitabından (2026-09-20); bot bunları uygulamaz, yetkili uygular.
// Discord sınırları: bir mesajda en fazla 10 embed ve toplam 6000 karakter → kart 2 mesaja (4'er embed) bölünür; testte kontrol edilir.

import { EmbedBuilder, type Guild } from "discord.js";
import { getGuildSettings, setGuildSetting } from "../db/settings.ts";
import { VALUE_RULE } from "../deger/value.ts";
import type { AppContext } from "../discord/types.ts";
import { UI_COLORS } from "../discord/ui.ts";
import {
  CONFIRMS_TO_FINAL,
  HOST_SETUP_MIN,
  MODES,
  RANKED_MODES,
  SHOW_UP_MIN,
  K_FACTOR,
  K_PLACEMENT,
  LOBBY_WAIT_MIN,
  MATCH_RANGE_START,
  PLACEMENT_MATCHES,
  REPORT_AUTO_FINAL_MS,
  RUSH_GOALKEEPERS,
  RUSH_SIZE,
  START_RATING,
  durationText,
} from "../elo/rating.ts";
import { ELO_RANKED_ACTIVE } from "../elo/season.ts";
import { SEARCH_TTL_MIN } from "../hazirlik/view.ts";
import { FORFEIT_ALERT_PER_HALF, FORFEIT_ALERT_PER_SEASON } from "../lig/forfeits.ts";
import { TIEBREAK_NOTE } from "../lig/standings.ts";
import { FORFEIT_RIGHTS_PER_HALF, FORFEIT_SCORE, POSTPONE_RIGHTS_PER_HALF } from "../lig/validation.ts";
import { log } from "../logger.ts";
import { DISPUTE_EVIDENCE_MAX } from "../mac/dispute.ts";
import { SCREENSHOTS_REQUIRED } from "../mac/validation.ts";
import { INTERRUPTION_RULE } from "../mac/view.ts";
import {
  DEADLINE_HOUR_TR,
  EXTEND_BY_MS,
  EXTEND_WITHIN_MS,
  NOSHOW_WAIT_MS,
  POSTPONE_REQUEST_TTL_MS,
  PROPOSALS_PER_TEAM,
} from "../saat/time.ts";
import { TEAM_SIZE_MAX, TEAM_SIZE_MIN } from "../takim/validation.ts";

const min = (ms: number) => Math.round(ms / 60_000);
const FOOTER = "TYL Lig Botu · Kurallar bot tarafından üretilir; sayılar botun uyguladığı kurallarla aynıdır.";

/** Discord: bir mesajdaki tüm embed'lerin toplam metni 6000 karakteri, bir açıklama 4096'yı aşamaz. */
export const EMBEDS_TOTAL_MAX = 6000;
export const DESCRIPTION_MAX = 4096;

// ---------------------------------------------------------------- 1. mesaj: lig işleyişi

function takvimEmbed(): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(UI_COLORS.info)
    .setTitle("📅 Takvim — Bir Gün, Bir Hafta")
    .setDescription("Mamoball'da **1 hafta = 1 gün**. Her günün akışı aşağıdaki gibidir (saatler Türkiye saati).")
    .addFields(
      {
        name: "🕑 02:00 — Yeni hafta başlar",
        value: [
          "• Haftanın **fikstürü**, güncel **puan durumu** ve **krallık görselleri** paylaşılır.",
          "• Her maç için saat ayarlama kanalında bir **konu** açılır; kaptanlar etiketlenir.",
          "• Bir önceki haftanın bildirilmeyen maçları 0-0 ve **puansız** kapanır.",
        ].join("\n"),
      },
      {
        name: `🕗 ${DEADLINE_HOUR_TR}:00 — Saat ayarlama biter`,
        value: [
          "• Bu saate kadar anlaşan takımların maç saati kesinleşir.",
          `• Anlaşamayanlarda bot karar verir (aşağıda "Süre dolunca").`,
          `• İlk teklif son ${min(EXTEND_WITHIN_MS)} dakikada geldiyse süre ${min(EXTEND_BY_MS)} dk uzar.`,
        ].join("\n"),
      },
      {
        name: `🌙 ${DEADLINE_HOUR_TR}:00 – 02:00 — Maçlar oynanır`,
        value: "Kararlaştırılan saatte maç oynanır; maç biter bitmez kaptan sonucu bildirir.",
      },
      {
        name: "🕐 01:59 — Son bildirim saati",
        value: "Bu saate kadar bildirilmeyen maç 0-0 biter, **iki takıma da puan yazılmaz** ve o haftanın istatistik girişleri kapanır.",
      },
      {
        name: "📌 Temel kural",
        value: "Yalnızca **bot üzerinden** (konu/kanal) yapılan anlaşmalar geçerlidir. DM'de yapılan anlaşma kanıt sayılmaz.",
      },
    );
}

function saatEmbed(): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(UI_COLORS.info)
    .setTitle("⏰ Saat Ayarlama, Erteleme ve Hükmen")
    .setDescription(`Maç saatini **kaptanlar** (C1/C2) belirler. Seçilebilecek saatler: **${DEADLINE_HOUR_TR}:00 – 02:00** arası, 15 dakikalık adımlarla.`)
    .addFields(
      {
        name: "1️⃣ Nasıl anlaşılır",
        value: [
          "**Saat Ayarla** → **Saat Teklifi Gönder** → rakip kaptanlar etiketlenir.",
          "Rakip: **Kabul Et** · yeni teklif · **Hükmen Ver** · **Ertele**.",
          "Teklifi gönderen taraf, rakip cevap verene kadar o maçta işlem yapamaz (sıra rakiptedir).",
        ].join("\n"),
      },
      {
        name: "2️⃣ Teklif hakkı",
        value: `Takım başına **${PROPOSALS_PER_TEAM} teklif**. İki takım da hakkını bitirir ve anlaşamazsa, bot **ilk iki teklifin ortasını** maç saati yazar.`,
      },
      {
        name: `3️⃣ Süre dolunca (${DEADLINE_HOUR_TR}:00)`,
        value: [
          `• Tek taraf teklif verdi, rakip cevaplamadı → **cevapsız taraf hükmen kaybeder (${FORFEIT_SCORE}-0)**.`,
          "• İki taraf da teklif verdi ama anlaşamadı → ilk tekliflerin ortası.",
          "• Hiç teklif yok → maç 02:00'de bildirilmemiş sayılır (0-0, puansız).",
        ].join("\n"),
      },
      {
        name: "⏸️ Erteleme",
        value: [
          "**Ertele** → rakibe sorulur. Kabul ederse maç hemen ertelenir; reddeder ya da " +
            `**${min(POSTPONE_REQUEST_TTL_MS)} dk** cevap vermezse yine ertelenir.`,
          "⚠️ **Erteleme hakkı her durumda talebi açan takımdan düşer** — rakibin kabul etmesi hakkı kurtarmaz.",
          "Ertelenen maç **sıradaki haftada** oynanır ve **tekrar ertelenemez**. Son haftada erteleme yoktur.",
        ].join("\n"),
      },
      {
        name: "🚫 Rakip gelmedi",
        value: `Kararlaştırılan saatten **${min(NOSHOW_WAIT_MS)} dk** sonra rakip gelmediyse, oda ekran görüntüsüyle **Rakip Gelmedi** açılır. Rakip **Geldik / İtiraz** diyebilir; kararı yetkili verir. Onaylanırsa gelmeyen taraf ${FORFEIT_SCORE}-0 hükmen kaybeder (hükmen hakkından düşer).`,
      },
      {
        name: "🎟️ Haklar (devre başına)",
        value: [
          `**${FORFEIT_RIGHTS_PER_HALF} hükmen** · **${POSTPONE_RIGHTS_PER_HALF} erteleme**. Her hükmen (kendi verdiğin, cevapsızlık, "rakip gelmedi") kaybeden takımın hakkından düşer.`,
          `Bir devrede **${FORFEIT_ALERT_PER_HALF}**, sezonda **${FORFEIT_ALERT_PER_SEASON}** hükmen/bildirmeme biriken takımı yetkili kapatabilir; kapatılan takımın kaptanları **sonraki sezon kaptan olamaz**.`,
        ].join("\n"),
      },
      {
        name: "🛠️ Yetkili: Saat Ata",
        value: "Taraflar anlaşamazsa yetkili maç konusundaki **Saat Ata** ile saati doğrudan belirler; kaptan tekliflerinin yerine geçer ve iki takım da uyar.",
      },
    );
}

function sonucEmbed(): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(UI_COLORS.success)
    .setTitle("⚽ Maç Sonucu, Kanıt ve İtiraz")
    .setDescription("Sonucu **yalnızca kaptanlar** bildirir, **yetkili** onaylar. Onaylanmadan puan tablosuna işlemez.")
    .addFields(
      {
        name: "1️⃣ Bildirim",
        value: `Maç biter bitmez kaptan **Maç Sonucu Bildir** → skor + **${SCREENSHOTS_REQUIRED} yarının ekran görüntüsü** (zorunlu) + kopma durumu.`,
      },
      {
        name: "2️⃣ Rakip teyidi",
        value: "Rakip kaptan **Skoru Onayla** ya da **Skor Yanlış** (kendi skorunu girer) der. İki kaptanın skoru farklıysa kararı yetkili verir.",
      },
      {
        name: "3️⃣ İstatistikler",
        value: "Her kaptan kendi kadrosundan oyuncu başına **gol / asist / CS** girer ve **Tamam** der. Girilen gol skoru aşamaz; eksik kalan goller **KK** (kendi kalesine) sayılır.",
      },
      {
        name: "4️⃣ Onay",
        value: "Yetkili **Onayla** (gerekirse önce **Skoru Düzelt**) → maç puan tablosuna işler ve sonuç kanalına düşer. Yanlış onayda **Onayı Geri Al** ile geri alınır, düzeltilip yeniden onaylanır.",
      },
      {
        name: "⚡ Kopma",
        value: INTERRUPTION_RULE,
      },
      {
        name: "⚖️ İtiraz",
        value: `Onaylanmış sonuca, **haftası kapanana kadar** (02:00) kaptan **İtiraz Et** ile başvurur: tür + açıklama + **1-${DISPUTE_EVIDENCE_MAX} kanıt** (zorunlu). Onay kanalında itiraz konusu açılır; yetkili kabul eder (onay geri alınır, skor düzeltilir) ya da reddeder. **Karar kesindir.**`,
      },
    );
}

function puanEmbed(): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(UI_COLORS.warning)
    .setTitle("🏆 Puan, Sıralama, Ödüller ve Değer")
    .addFields(
      {
        name: "Puan ve sıralama",
        value: [
          "Galibiyet **3**, beraberlik **1**, mağlubiyet **0**.",
          `${TIEBREAK_NOTE}.`,
        ].join("\n"),
      },
      {
        name: "👑 Krallık (her gün)",
        value: [
          "• **Gol / Asist / CS Kralı** — sezon toplamı, ilk 3.",
          "• **Maçın Adamı** — haftanın en çok gol+asist+CS yapan oyuncusu.",
          "• **Haftanın Takımı** — mevki başına 2 oyuncu (kayıtta mevkisi olmayan giremez).",
          "Yalnızca **onaylanmış** sonuçlar sayılır; onay bekleyen maçın istatistiği o günkü görsellere girmez.",
        ].join("\n"),
      },
      {
        name: "💶 Piyasa değeri (milyon €)",
        value: `${VALUE_RULE}\nKendi kartın: \`/profil\` · takımın: \`/takim\` · sıralama: \`/degerler\``,
      },
      {
        name: "🏛️ Sezon sonu",
        value: "Lig bitince şampiyon, krallar ve sezonun takımı arşivlenir: `/gecmis` ile geçmiş sezonlara bakılır.",
      },
    );
}

// ---------------------------------------------------------------- 2. mesaj: kadro, oyun, ELO/Ranked, disiplin

function kadroEmbed(): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(UI_COLORS.info)
    .setTitle("📋 Kayıt, Kadro ve Transfer")
    .addFields(
      {
        name: "🪪 Kayıt",
        value: "Kayıt kanalındaki **Lige Kayıt Ol** → oyun içi isim, `#` ile başlayan oyun ID'si, mevki ve oyun içi profil ekran görüntüsü. Yetkili onaylayınca kayıtlı rolünü alırsın ve takma adın oyun içi ismin olur. Kayıt **kalıcıdır**, her sezon tekrar yapılmaz.",
      },
      {
        name: "🔒 Kimlik",
        value: "Oyun içi isim ve **#ID** kayıttakiyle aynı olmalıdır. Sezonda **1 kez** isim/ID değişikliği talep edilebilir (**İsim/ID Değişikliği İste**, yetkili onaylı). Kayıtsız ya da kadro dışı oyuncu oynatmak itiraz konusudur.",
      },
      {
        name: "👥 Kadro",
        value: `Bir takım **${TEAM_SIZE_MIN}-${TEAM_SIZE_MAX} kişi**: C1 kaptan + C2 kaptan + oyuncular. Bir oyuncu sezonda **yalnızca bir** takımda olabilir. Başvuruyu kaptanlardan biri gönderir; herkes kayıtlı-onaylı olmalıdır.`,
      },
      {
        name: "🔁 Transfer dönemi",
        value: [
          "Dönem açıkken transfer kanalındaki butonlar çalışır:",
          "• **Oyuncu Transfer Et** *(kaptanlar)* — yalnızca **takımsız** oyuncu alınabilir; talep yetkili onayına düşer.",
          "• **Oyuncu Feshle** *(kaptanlar)* — kadrodan oyuncu çıkarır (kaptanlar feshedilemez).",
          "• **Kendini Feshle** *(oyuncular)* — takımdan ayrılır; geri dönüş ancak yeni bir transferle olur.",
          "Takımı olan oyuncu transfer edilemez: önce feshedilmesi gerekir.",
        ].join("\n"),
      },
      {
        name: "🛠️ Zorunlu transfer / fesih",
        value: "Sezon içinde de yetkililer tarafından yapılabilir (ticket aç, yetkili karar verir). İşlem transfer/fesih kanalına yansır ve loglanır.",
      },
    );
}

function oyunEmbed(): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(UI_COLORS.warning)
    .setTitle("🎮 Oyun Kuralları (maç içi)")
    .addFields(
      {
        name: "Maç düzeni",
        value: "4v4 sahası, 2 devre **7+7 dk**. Devre arası ve duraklatma **2 dk**; her yarıda takım başına toplam **3 P**. Odada takım başına en fazla 7 oyuncu. İki takım kaptanının da hakem yetkisi olur; odayı tarafsız bir hakem kurduysa taraflara hakemlik verilmez.",
      },
      {
        name: "Kadro ve eksik oyuncu",
        value: [
          "• Takım listesinde olmayan (**kaçak**) oyuncu oynatan takım **3-0 hükmen** kaybeder; oyuncu ve kaptanı disiplin cezası alır.",
          "• Rakip 3 kişiyse maç oynanır; 3'ün altına düşerse maçın bitmesi beklenir ve skor ekran görüntüsü alınır.",
          "• Rakip 3 kişiyle oynuyorsa en fazla **5 gol** sayılır.",
          "• Bir takım 2 kişi kalırsa otomatik P (2 dk).",
        ].join("\n"),
      },
      {
        name: "Oda düzeni ve fair-play",
        value: [
          "• Sabote eden / rahatsızlık veren oyuncu önce uyarılır, sürerse odadan çıkarılabilir.",
          '• "4 kuralı"nı ihlal eden oyuncuya kaptanlar kırmızı kart verebilir; **yanlış** kırmızı kart veren taraf hükmen mağlup sayılır.',
          "• Fair-play zorunlu değildir; zorla yaptırılırsa yaptıran taraf hükmen mağlup olur. FP dışı hareketle atılan gol geçersiz sayılabilir.",
        ].join("\n"),
      },
      {
        name: "Kanıt",
        value: `Her iki yarının ekran görüntüsü **zorunludur** (sonuç formu ister). **KK** golleri video paylaşılmadıkça geçersiz sayılabilir (yetkili kararı). Hakaret durumunda ekran görüntüsü alınıp yetkiliye iletilir.`,
      },
      {
        name: "Diğer",
        value: "Türk olmayan takımlarla ilk yarı rakibin inisiyatifiyle EU, ikinci yarı TR sunucusunda oynanır. Bir sorun olursa **İtiraz Et** ya da yetkiliye ulaş.",
      },
    );
}

function eloEmbed(): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(UI_COLORS.info)
    .setTitle("⚡ ELO ve 🎯 Ranked")
    .setDescription("Lig dışı iki rekabet sistemi. Kanalları ve sonuçları ayrıdır; **puan ortaktır** (ELO maçı da Ranked maçı da aynı puanı değiştirir).")
    .addFields(
      {
        name: "⚡ ELO (4v4 solo kuyruk)",
        value: [
          `Kuyruğa **Kaleci** ya da **Hücum** olarak gir. **${RUSH_SIZE} kişi** ve tam **${RUSH_GOALKEEPERS} kaleci** olunca bot puanlara göre dengeli iki takım kurar ve maç konusu açar.`,
          "Mevki değiştirmek için önce sıradan çıkılır. Sıra doluyken (ör. 1 kaleci + 7 hücum) giren kaleci, **en son giren hücumu** sıradan çıkarıp yerine geçer.",
          `Maç: ${durationText("rush")}, beraberlikte **altın gol**. Kartın: \`/elo\``,
        ].join("\n"),
      },
      {
        name: "🎯 Ranked (1v1 · 2v2 · 3v3)",
        value: [
          "Lobini kur, arkadaşlarını davet et, herkes kabul edince **Eşleşme Ara**. Bot aynı modda en yakın puanlı lobiyle eşleştirir.",
          `Süreler: ${RANKED_MODES.map((m) => `**${MODES[m].short}** ${durationText(m)}`).join(" · ")}. Beraberlikte **altın gol**.`,
          `Eşleşme aralığı ±${MATCH_RANGE_START} puanla başlar, bekledikçe genişler. Kartın: \`/rank\``,
        ].join("\n"),
      },
      {
        name: "🏠 Oda (ikisinde de)",
        value: `Her maçın odası **numaralıdır** (ör. **TYL #12**) ve **3 haneli şifresi** maç kartında yazar; aynı anda birden çok maç olsa da lobiler karışmaz. **Oda kurucu** odayı **${HOST_SETUP_MIN} dk** içinde kurmak zorundadır; kurmazsa ceza alır. Başka ad/şifre koyan da ceza alır. Lobide en fazla **${LOBBY_WAIT_MIN} dk** beklenir.`,
      },
      {
        name: "🤝 Hazırlık Maçı (4v4)",
        value: [
          "Takımların birbirini denemesi içindir; **kendi kanalından** yürür (lobi, maç konusu, sonuç). Lobi kurma ve sonuç bildirme Ranked ile aynıdır.",
          `Süre ${durationText("r4v4")}. **Puansızdır:** sonuç ELO / Ranked puanını değiştirmez. Odaya gelmeyene eşleşme arama yasağı verilebilir.`,
        ].join("\n"),
      },
      {
        name: "📸 Sonuç (ikisinde de aynı)",
        value: `Maç bitince **Sonuç Bildir**: skor + **ekran görüntüsü zorunlu**, beraberlik yok. Rakip takımdan **${CONFIRMS_TO_FINAL} onay** ya da **${min(REPORT_AUTO_FINAL_MS)} dk** itirazsız → sonuç kesinleşir, puanlar işlenir. İtiraz varsa kararı yetkili verir.`,
      },
      {
        name: "📊 Puanlar",
        value: `Tek ortak puan: ELO ve Ranked maçlarının hepsi aynı puanı değiştirir. Herkes **${START_RATING}** puanla başlar; seviye **Lv1–Lv10**. Değişim gerçek Elo formülüyle: K=${K_FACTOR} (ilk ${PLACEMENT_MATCHES} maçta ${K_PLACEMENT}). **Günlük maç sınırı yoktur** — istediğin kadar oynayabilirsin.`,
      },
      {
        name: "⚠️ Cezalar",
        value: [
          `**Eşleşme bulununca ${SHOW_UP_MIN} dk içinde odaya gelmek zorunludur.** Gelmeyeni ekran görüntüsüyle maç konusunda yetkiliye bildirin.`,
          "Yetkilinin verebileceği cezalar: **puan cezası** (örn. −50) ve/veya **süreli yasak** — 1 saat, 6 saat, 1 gün, 3 gün, 7 gün.",
          "Yasaklı oyuncu o sistemde **kuyruğa giremez / eşleşme arayamaz**, açık lobisi dağılır.",
          "Ceza sebepleri: oda kurucunun odayı kurmaması, odaya gelmemek, maçı yarıda bırakmak, kaleye geçmemek, sabote etmek, oda adını/şifresini değiştirmek, sonucu yanlış bildirmek.",
        ].join("\n"),
      },
    );
}

/** ELO ve Ranked kapalıyken (2026-10-08) onların yerine: yeni Hazırlık Maçı (puansız rakip bulma). */
function hazirlikEmbed(): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(UI_COLORS.info)
    .setTitle("🤝 Hazırlık Maçı")
    .setDescription("Takımların birbirini denemesi için rakip bulma sistemi. **Puan ve sonuç yoktur**; ELO ve Ranked bu sezon kapalıdır.")
    .addFields(
      {
        name: "🔎 Rakip arama",
        value: `Hazırlık maçı kanalındaki **Rakip Ara** → takımının adını yaz. **TYL HZ** rolündekiler etiketlenir. Başka bir takım da arayınca eşleşirsiniz; eşleşmeyen arama **${SEARCH_TTL_MIN} dk** sonra düşer. Rolü paneldeki 🔔 butonuyla alıp bırakabilirsin.`,
      },
      {
        name: "🏠 Eşleşince",
        value: "Etiket hazırlık kanalına görselle, sohbete yazıyla ve **DM**'den gelir; alt başlık açılır. Oda **numaralıdır** (ör. **TYL HZ #12**), odayı ilk arayan kurar. **2 haneli şifre yalnızca DM'den** gelir (DM kapalıysa alt başlıktaki **Şifreyi Göster**); şifreyi sohbete yazmak yasaktır. Maç bitince **Maç Bitti**.",
      },
    );
}

function disiplinEmbed(): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(UI_COLORS.error)
    .setTitle("⚖️ Disiplin (yetkili uygular)")
    .setDescription("Cezalar mevcut sezon programından **maç** ya da **sezon** meni olarak verilir.")
    .addFields(
      {
        name: "Söz ve davranış",
        value: [
          "• Alaycı ifade — **1 maç**",
          "• Tarafa hakaret / küfür — **1-2 maç**",
          "• Değerlere hakaret — **2-3 maç**",
          "• Dinî / millî değerlere hakaret — **6 maç**",
        ].join("\n"),
      },
      {
        name: "Maç ve oda",
        value: [
          "• Maç odasını sabote etme ya da girişimi — **2-6 maç**",
          "• Belirtilmemiş ID ile oynamak — **5 maç**",
          "• Maç bitmeden odayı resetlemek — **1 sezon**",
        ].join("\n"),
      },
      {
        name: "Takım ve kadro",
        value: [
          "• Takım kapatmak — **mevcut + sonraki sezon**",
          "• Takımında olmayan oyuncuyu oynatmak (kaptana) — **1 sezon**",
          "• Takımda olmadan oynamak — **1 sezon**",
          "• Fesih / zorunlu fesih olmadan takımdan ayrılmak — **1 sezon**",
          "• Fake (onaysız) hesapla oynamak — **1 sezon**",
        ].join("\n"),
      },
      {
        name: "​",
        value: "-# TYL Yönetim Kurulu bu maddeleri düzenleme ve değiştirme hakkını saklı tutar.",
      },
    )
    .setFooter({ text: FOOTER })
    .setTimestamp();
}

/** Kurallar kanalına atılacak mesajlar; her mesaj en fazla 4 embed ve 6000 karakter (testte kontrol edilir). */
export function buildRulesPages(): EmbedBuilder[][] {
  return [
    [takvimEmbed(), saatEmbed(), sonucEmbed(), puanEmbed()],
    [kadroEmbed(), oyunEmbed(), ELO_RANKED_ACTIVE ? eloEmbed() : hazirlikEmbed(), disiplinEmbed()],
  ];
}

/** Embed'lerin Discord'un saydığı metin uzunluğu (başlık + açıklama + alanlar + altbilgi). (saf) */
export function embedsLength(embeds: readonly EmbedBuilder[]): number {
  return embeds.reduce((sum, e) => {
    const d = e.toJSON();
    return (
      sum +
      (d.title?.length ?? 0) +
      (d.description?.length ?? 0) +
      (d.footer?.text.length ?? 0) +
      (d.author?.name.length ?? 0) +
      (d.fields ?? []).reduce((s, f) => s + f.name.length + f.value.length, 0)
    );
  }, 0);
}

function storedIds(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

/**
 * Kural kartını kurallar kanalına **baştan** atar: eski kart mesajları silinir, sayfalar sırayla gönderilip sabitlenir.
 * Uyarı metni döner (null → tamam).
 */
export async function upsertRulesCard(ctx: AppContext, guild: Guild): Promise<string | null> {
  const settings = getGuildSettings(ctx.db, guild.id);
  if (!settings.rulesChannelId) return "Kurallar kanalı ayarlı değil (Kanal Ayarla → Genel kanallar).";
  try {
    const channel = await guild.channels.fetch(settings.rulesChannelId);
    if (!channel || !channel.isTextBased() || !channel.isSendable()) return "Kurallar kanalı bulunamadı ya da bot yazamıyor.";

    // Eski kart (tek mesajlı eski sürüm dahil) silinir; silinemezse uyarı verilir, kart yine de yenilenir.
    const old = [...storedIds(settings.rulesMessageIds), ...(settings.rulesMessageId ? [settings.rulesMessageId] : [])];
    let undeleted = 0;
    for (const id of new Set(old)) {
      const existing = await channel.messages.fetch(id).catch(() => null);
      if (!existing) continue;
      const deleted = await existing.delete().then(() => true).catch(() => false);
      if (!deleted) undeleted++;
    }

    const ids: string[] = [];
    for (const embeds of buildRulesPages()) {
      const sent = await channel.send({ embeds });
      ids.push(sent.id);
      await sent.pin().catch((err: unknown) => log.warn("Kural kartı sabitlenemedi (Mesajları Yönet izni?)", { err }));
    }
    setGuildSetting(ctx.db, guild.id, "rulesMessageIds", JSON.stringify(ids));
    setGuildSetting(ctx.db, guild.id, "rulesMessageId", ids[0] ?? "");
    return undeleted > 0 ? `Eski kural mesajlarından ${undeleted} tanesi silinemedi (Mesajları Yönet izni?); elle silebilirsiniz.` : null;
  } catch (err) {
    log.error("Kural kartı gönderilemedi", { err });
    return "Kural kartı gönderilemedi; kanal izinlerini kontrol edin.";
  }
}
