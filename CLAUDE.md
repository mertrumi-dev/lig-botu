# LİG BOTU — Claude Code çalışma notu

Mamoball oyununun Discord üzerinden yürütülen **TYL** ligi (Türkiye Yüceler Ligi; 1. sezondan başlar) için Discord botu. Bot 2026-09-26'da TYL
sunucusunda (1343134947418046486) `TYL BOT` olarak çalışmaya başladı; tüm metinler TYL'dir. Kural kitabı ve mesaj biçimleri
örnek alınan TPL liginden geldi — aşağıdaki "TPL" referansları o kaynağı gösterir, ürün adı değildir. Kullanıcı (Mert) ile sistemler tek tek
kurulur; bir sistem Discord'da canlı doğrulanmadan sonrakine geçilmez. İki bilgisayar (Mac / Windows) aynı GitHub deposunu kullanır;
bot aynı anda yalnızca bir makinede çalışır.

## Çalışma kuralları (aynen uygula)

- Günlük, sade Türkçe; kullanıcı kod bilmiyor. Her anlamlı değişiklikte: önce ne oluyordu, neden, ne değişti, artık ne olacak,
  nasıl doğrulandı, kalan risk. Satır satır kod dökme, küçümseme.
- İsteği anla; kafandan özellik ekleme, eski gereksinimi geri getirme, ürün davranışını sessizce değiştirme. Farklı yorumlar ürünü
  değiştiriyorsa TEK net soru sor; küçük ayrıntıları mimariye uygun kendin çöz. İstek açıksa onay beklemeden ilerle.
- Her bulguyu etiketle: DOĞRULANDI / SOURCE_ONLY / ŞÜPHE / BİLİNMİYOR. Runtime/Discord kanıtı olmadan "çözüldü" deme; build/test
  geçmesi Discord doğrulaması değildir.
- Aşamalar: İNCELE → YENİDEN ÜRET → KÖK NEDEN → PLAN → KÜÇÜK UYGULAMA → TEST → RUNTIME DOĞRULAMA → REGRESSION → COMMIT → RAPOR.
  Kapanış: VERIFIED_FIXED / VERIFIED_ALREADY_CORRECT / BLOCKED_EXTERNAL / DEFERRED / NO_ACTION.
- Her görev ayrı, anlamlı commit; mesaj sonuna `Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>`.
- Uygulamadan önce kısa "Temel Hazırlık Kontrolü". Öngörülebilir hata senaryolarını (çift tıklama, eşzamanlılık, restart, yetkisiz
  kullanım, hata yolu) kabul kriterine ve teste çevir. Varsayımsal ihtiyaçlar için altyapı kurma; gereksiz katman/ikinci doğruluk
  kaynağı ekleme; görev dışı dosyalara dokunma.
- Token/sır asla çıktıda gösterme (.env değerlerini okuma/yazma).
- Gerçek Discord erişimin yok: canlı testi kullanıcı yapar. Adım + beklenen sonuç tablosu ver; sonucu almadan ve `data/logs/bot.log`
  ile teyit etmeden "doğrulandı" deme. Kısa ara güncellemeler ver.

## Teknik yapı

- Node 24+ (Mac'te 26), discord.js 14.27, TypeScript type-stripping (`node src/index.ts`; `tsc --noEmit` yalnızca tip). Import'lar `.ts`.
- SQLite `node:sqlite`, tek dosya `data/lig.sqlite`; sıralı migration'lar `src/db/migrations.ts` (uygulanmış migration değiştirilmez,
  yenisi eklenir). Resimler `data/uploads/`.
- Discord: yalnızca `Guilds` intent; tek `interactionCreate` dispatcher (`src/discord/interactions.ts`); komutlar isme, buton/form'lar
  customId önekine göre (`kayit`, `takim`, `yetkili`, `lig`, `mac`, `saat`, `itiraz`, `kimlik`, `transfer`, `elo`). Tüm mesajlar `src/discord/ui.ts` embed kartları. Yetkili komut cevapları
  herkese açık; oyuncuya dönenler ve panel/buton cevapları kişiye özel; asıl kayıt log kanalına (`src/discord/audit.ts`).
- **Görünüm dili (2026-09-21 cila; değiştirme, uy):** renkler yalnızca `UI_COLORS` (bilgi mavi, başarı yeşil, bekleyen/uyarı sarı,
  hata/red kırmızı, kapanmış gri; tek istisna lig yönetimi altın `LEAGUE_COLOR`). Altbilgi `TYL Lig Botu[ · bağlam]` (günün maçları
  kartı kullanıcı formatı: lig · hafta). Başlıkta noktalama yok; `ui.success/warning/error` ✅/⚠️/❌ ekler, başlığa ikinci emoji koyma.
  Butonlar: Onayla ✅ yeşil, Reddet ❌ kırmızı, Geri Al ↩️, herkese açık kartlarda yetkili/rakip butonlarına "(yetkili)" / "(rakip)"
  eki; "Evet, …" onay adımı geri alınamaz işlemde kırmızı. Durumlar ikon + kelime (renk/ikon tek başına anlam taşımaz).
- Komut kaydı: sunucuda deploy scripti komut dosyaları değişince otomatik yapar; yerelde `npm run deploy`. Çalıştırma `npm start` (yalnız sunucuda). Test `npm test`, tip `npm run check`.
  Test verisi: `npm run seed:test` / `-- --temizle`.
- Env: `DISCORD_TOKEN`, `DISCORD_CLIENT_ID`, `DISCORD_GUILD_ID` (zorunlu), `DATA_DIR`, `LOG_LEVEL`. `.env` ve `data/` git dışıdır;
  makineler arasında elle taşınır.

## Ürün kararları (verildi, tekrar sorma)

- **Ayrı kayıt adımı yok (kullanıcı kararı 2026-10-07/08; PR #20, migration 36):** oyuncu veritabanına takım başvurusuyla
  (kaptan formdan sonra kadroda veritabanında OLMAYANLARIN "İsim #id mevki" satırını girer; kayıtlıların ID'si sorulmaz — kullanıcı
  kararı 2026-10-09; değiştiyse başvuru cevabındaki **ID Değiştir** → kadrodan oyuncu + yeni isim/ID → yetkili onaylı kimlik talebi,
  sezonda 1 hak, `kimlik:takim:<başvuru>`), transferle (formda isteğe bağlı isim #ID) ya da ELO/Ranked butonunda açılan kayıt penceresiyle girer; yetkili onayı yok.
  Kayıtlı oyuncu rolü = veritabanında olmak (girişte verilir; herkese otomatik rol YOK). Migration 36 tüm oyuncu/takım/maç/ELO
  verisini sildi (öncesinde `lig.before-36-*.sqlite` yedeği) ve rolü veritabanında olmayanlardan bir kez aldırır (Server Members
  Intent açıkken; `maintenance_tasks`). Eski "Lige Kayıt Ol" butonu yalnızca bilgi verir. Aşağıdaki eski kayıt akışı tarihçedir.
- Oyuncu kaydı kalıcı; takım başvuruları sezona bağlı. Kayıt: buton → form (isim, `#id`, **mevki** GK/DEF/OS/FW, **oyun içi profil ekran görüntüsü** — 2026-10-03: profil resmi değil; görsellerde fotoğraf olarak çizilmez, yalnızca yetkili kartı ve ID kartında görünür) → yetkili onay/red.
  Mevki yetkili panelinden (Oyuncu Güncelle) de değiştirilir; eski kayıtlarda boş olabilir (haftanın takımına giremez).
  Onayda kayıtlı rolü, takma ad = **yalnızca oyun içi isim** (ID takma ada yazılmaz), ID kanalına profil resmi + isim + ID kartı.
  İsim/ID değişikliğini yalnızca yetkili yapar (panel); kart güncellenir.
  **Manuel kayıt (2026-10-04):** formu gönderemeyen oyuncu (dosya alanını göstermeyen eski Discord uygulaması) profil ekran görüntüsünü
  yetkiliye iletir; yetkili paneli → **Manuel Kayıt** (yetki `oyuncu-duzenle`; üye, isim, ID, mevki, ekran görüntüsü) → kayıt doğrudan onaylı
  (rol, takma ad, ID kartı, yetkili kanalına onaylı kart). Kayıt formundaki dosya alanı Discord'da isteğe bağlı, eksikse bot reddeder.
- Takım başvurusu: tek form (ad, logo PNG/JPG — 256 KB'ı aşarsa bot küçültür, `takim/logo.ts`, kullanıcı isteği 2026-10-09; yükleme ≤ 10 MB, C1, C2, 2-5 oyuncu); gönderen kaptan olmalı; herkes onaylı kayıtlı; oyuncu
  sezonda tek takımda. Kapanışta toplu onay; onayda takım rolü (logo rol ikonu — sunucu Boost 2+ ise), rol kadroya, kaptan rolü C1/C2'ye.
  Logo alanı Discord'da isteğe bağlı (dosya alanını göstermeyen eski uygulamalar formu takmasın, 2026-10-06); yeni başvuruda eksikse bot reddeder.
- Yetki: kişiye verilir. Ana yönetici = sunucu sahibi + `/ayar ana-yonetici`. **İlk ana yöneticiyi** (kullanıcı kararı 2026-09-26: lig
  sunucusunun tacı botu kuranda olmayabiliyor) sunucuda hiç ana yönetici yokken **Yönetici** izni olan biri atar (`canManageMainAdmins`);
  ilk atamadan sonra yalnızca sahip ve ana yöneticiler ekleyip çıkarır. Panelden Yetki Yönet (oyuncu-duzenle, takim-duzenle).
  Onay/red yetkisi = yetkili rolü veya Sunucuyu Yönet. **Sunucu geneli kanallar** panelden Kanal Ayarla (üç form: **Genel** = yetkili/
  log/ID/kurallar; **ELO** = Rush kuyruk, ELO maç, ELO sonuç, ELO liderlik; **Ranked** = lobi, Ranked maç, Ranked sonuç, Ranked
  liderlik — ELO/Ranked isteğe bağlı); `/ayar` yalnızca roller. **Maç, krallık ve duyuru kanalları lige özeldir** (kullanıcı kararı 2026-09-20: her ligin kendi
  kategorisi var — TPL'de Premier Lig / Championship / League One): lig kartı → **Kanallar** → "Maç kanalları" (sonuç onay, sonuçlar,
  saat ayarlama, günün maçları, duyuru) / "Krallık kanalları" (krallık, haftanın oyuncusu, haftanın takımı); `leagues.*_channel_id`
  (migration 25; eski `guild_settings` sütunları okunmaz, mevcut liglere bir kez kopyalandı). Zorunlular ayarlanmadan lig başlatılamaz;
  isteğe bağlılar (duyuru, haftanın oyuncusu/takımı) boş bırakılabilir. Katalog: `src/lig/channels.ts`; /durum her bitmemiş ligi kontrol eder.
- Discord kişi seçici filtrelenemez (kayıtsızlar listede görünür, gönderimde reddedilir) — kullanıcı "olduğu gibi kalsın" dedi.
- **Kural kartı (yetkili paneli → Kural Kartı; yeniden tasarım 2026-09-26):** kurallar kanalında **2 sabit mesaj × 4 embed** —
  1) Takvim · Saat ayarlama/erteleme/hükmen · Maç sonucu/kanıt/itiraz · Puan-ödül-değer, 2) Kayıt-kadro-transfer · Oyun kuralları ·
  ELO/Ranked · Disiplin. Metin alanlara (fields) bölünmüştür; sayılar koddan gelir. Buton her basışta eski mesajları **siler ve**
  **baştan atar** (`rules_message_ids` JSON, migration 29); mesaj başına ≤ 6000 karakter, alan ≤ 1024 (test).
  Men cezası defteri yok (kullanıcı kararı "4 yapma"); KK videosu isteğe bağlı (kart: "geçersiz sayılabilir, yetkili kararı").
- **Takım adı / logo (yetkili, 2026-09-20; TPL pl・duyuru pratiği):** yetkili paneli → Takım Adı / Logo → takım seç → form (ad, isteğe bağlı
  logo). Bekleyen ya da onaylı takımda (`updateTeamIdentity`); onaylıda rol adı/ikonu güncellenir, logo değiştiyse eski emoji silinir
  (yenisi ilk sonuçta oluşur), yetkili kanalındaki kart yenilenir ve **duyuru kanalına** "X takım adını ve logosunu Y olarak güncellemiştir"
  (kaptanlar + takım rolü etiketli, logo ekli). Duyuru **ligin** duyuru kanalına gider (lig kartı → Kanallar; isteğe bağlı); takım bu
  sezon bir ligde değilse ya da kanal ayarlı değilse yalnızca uyarı. Aynı kanala **Takım Geçir** ("X yerine Y lige dahil olmuştur") ve
  lig başlarken **"N. Sezon Takımları"** düşer.
- Lig: ana yönetici Lig Ayarla → oluştur (ad, takım sayısı, takımlar + kadro, fikstür/puan kanalları), bekleyen ligde düzenle, başlat →
  çift devreli fikstür. **Sezonda birden çok lig olabilir** (1. Lig, 2. Lig…; kullanıcı kararı 2026-09-20 — tek lig kısıtı migration 16 ile
  kaldırıldı); bir takım sezonda tek ligde, lig adı sezonda tekil. **Mamoball'da 1 hafta = 1 gün**: her gün 02:00 TR sıradaki hafta + puan durumu. Her takım devre başına 3 hükmen,
  3 erteleme hakkı (Ertele sayar; **her hükmen** kaybedenin hakkından düşer — Hükmen Ver, cevapsızlık, rakip gelmedi; kullanıcı kararı 2026-10-05).
- Lig devam ederken (ana yönetici, lig kartı): **Takım Kapat** → slot kapalı; sırası gelmiş oynanmamış maçları hemen, sonrakiler
  her haftanın paylaşımında **hükmen 3-0** (iki taraf da kapalıysa skorsuz, sayılmaz). **Takım Geçir** → havuzdan (onaylı, ligde
  olmayan) takım kapalı slota geçer; kalan maçları, puanı ve geçmiş hükmenleri **devralır** (tabloda tek satır). Kapalı/devredilmiş
  takım başka lige alınamaz. Fikstür görselinde skor yok; metinde hükmen maç "⚖️ hükmen", kapalı takım "(kapandı)".
- **Puan tablosu sıralaması (2026-09-20):** puan → ikili averaj (eşit puanlı küme içi maçlar: puan/averaj/atılan gol) → genel averaj →
  atılan gol → en az hükmen kaybı → en az yenilen gol → ad; puan mesajının altında dipnot. **Bildirilmeyen maç** (02:00) 0-0 kapanır,
  `matches.unreported=1`, oynanmış sayılır ama iki takıma da puan/gol yazılmaz.
- **Hükmen birikimi (2026-09-20):** takım bir devrede 3, sezonda 4 hükmen kaybı + bildirmeme toplamına ulaşınca yetkili kanalına bir kez
  "Takımı Kapat / Yok Say" kartı (`team_alerts`). Takım kapatılınca C1/C2'ye sonraki sezon kaptanlık yasağı
  (`players.captain_ban_until_season`; başvuru formu reddeder, oyuncu olabilir). **Canlı puan durumu:** puan kanalında sabit mesaj
  (`leagues.live_standings_message_id`), her onay/geri alma/hükmen/kapatma ve günlük paylaşımda yeniden çizilir.
- **Görseller (TYL tasarımı, 2026-09-26):** fikstür, puan tablosu, krallık, haftanın oyuncusu/takımı ve sonuç çizgisi şablon dosyası
  olmadan koddan çizilir; ortak stil `src/gorsel/tyl.ts` (siyah zemin, kırmızı paneller, Saira Condensed, logo `assets/brand/logo.png`).
  Logo değişince tüm görseller kendiliğinden uyar. Fikstür yalnızca hafta hafta atılır.
  **Kanal mesajları görsel (kullanıcı kararı 2026-09-26: "yönetim/yetkili panelleri hariç her şey görsel"):** günün maçları kartı
  (`src/gorsel/macgunu.ts`: iki logo + ad, ortada saat ya da ERTELENDİ, altta iki kadro), saat ayarlama başladı, transfer dönemi
  açıldı/kapandı, transfer ve fesih kartları (onayda ayrıca "RESMİ TRANSFER" görseli) (`src/gorsel/duyuru.ts`; veri `src/saat/daily.ts`, `src/transfer/images.ts`). Mesajda kısa
  metin satırı + etiketler + butonlar aynen kalır; görsel çizilemezse eski yazılı kart gider. Yetkili panelleri ve onay kartları yazılı kalır.
  **Maç sonucu ve maç konusu mesajları da görsel** (kullanıcı kararı 2026-09-26: "tıklananlar hariç bot yazı atmasın"): ortak iskelet
  `src/gorsel/mackart.ts` (iki logo + ad, ortada skor / saat / ERTELENDİ / hükmen skoru, altta G/A/CS tabloları, durum şeridi ya da maddeler);
  sonuç `mac/post.ts`, konu mesajları (açılış, teklif, eski teklif, karar, erteleme talebi ve cevabı, rakip gelmedi, kapanış) `saat/images.ts`. Duyurular da görsel (sezon takımları, isim/logo, takım geçir; `lig/announce.ts`). ELO/Ranked da görsel (`src/gorsel/rekabet.ts`,
  veri `src/elo/images.ts`): Rush kuyruğu, Ranked paneli, lobi kartı, maç kartı (takımlar Kırmızı/Mavi, host, oda/şifre), kesin sonuç
  (puan değişimi + SS ayrı ek), iptal, liderlik (Rush ilk 15, Ranked mod başına ilk 10), ceza, `/elo` ve `/rank`. Sonuç onay kartı yazılı kalır.
- **Maç sonucu:** yalnızca kaptan (C1/C2) bildirir — panel/fikstür mesajındaki buton, o haftaki kendi maçı otomatik. Tek form: skor +
  iki yarının ekran görüntüsü (zorunlu) + KK videoları (0-10). Bildirim hemen **maç sonuç onay kanalına** düşer (kaptanlar + yetkililer);
  rakip kaptanlar etiketlenir. Her kaptan kendi kadrosundan oyuncu başına gol/asist/CS girer (sınırsız satır, isteğe bağlı), **Tamam** der;
  girilen gol skoru aşamaz; KK = skor − girilen gol. Yetkili (yetkili rolü / Sunucuyu Yönet) **Onayla** (veya **Skoru Düzelt**) →
  maç puan tablosuna işlenir ve **maç sonuçları kanalına** skor + KK + istatistikler + görüntüler düşer. Süre: 01:59 — 02:00'de
  sıradaki hafta atılırken bildirilmemiş maç 0-0 biter, o haftanın girişleri kapanır; bekleyen bildirim onayı bekler. Onay ve sonuç
  kanalları lige özel (lig kartı → Kanallar). Test: `seed:test -- --kaptan ID1,ID2` gerçek kullanıcıları sırayla test takımlarının C1'i yapar.
- **Sonuç kanalı formatı** (2026-09-26'dan beri asıl içerik görsel + tek skor satırı; aşağıdaki yazılı format görsel çizilemezse yedek; kullanıcının elle yazdığı format, embed değil): `Ev <emoji> 3 – 1 <emoji> Dep`, boş satır, takım başına
  `<emoji> | Oyuncu ⚽⚽🅰️` satırları (KK satırı dahil), takımlar arası `– – – – – –`, altında TYL çizgi görseli (`renderDivider`).
  Ekran görüntüsü sonuç kanalına GİTMEZ. Hükmen ve süre sonu 0-0 maçlar da aynı formatta `( Hükmen )` / `( Sonuç bildirilmedi )` (hiç saat teklifi yapılmamışsa `( Saat önerisi yapılmadı )`).
  Takım emojisi: bot logodan sunucu emojisi oluşturur (İfadeleri Yönet izni gerekir; yoksa ad yalnız). Gol/asist/CS emojileri
  `/ayar emoji` ile (varsayılan ⚽ 🅰️ 🧤). KK videoları skor formunda değil, ayrı isteğe bağlı buton.
  **Onayı Geri Al** (onaylı kartta, yetkili): bildirim yeniden bekler, maç puan tablosundan düşer; Skoru Düzelt + Onayla ile sonuç
  kanalındaki **aynı mesaj düzenlenir** (`match_reports.result_message_id`). **Geç onay:** haftası kapanmış (sıradaki hafta atılmış ya da
  lig bitmiş) bir sonuç onaylanınca o haftanın krallık görselleri (liderler + maçın adamı + haftanın takımı) "geç onay" notuyla yeniden atılır.
  **Rakip teyidi (2026-09-20):** bekleyen kartta rakip kaptana "Skoru Onayla / Skor Yanlış" (Skor Yanlış → kendi skorunu girer;
  `match_reports.opponent_confirm`); kart "iki kaptan hemfikir" ya da "farklı skor" gösterir, yetkili Skoru Düzelt ile karar verir (otomatik onay yok).
  **Kopma:** skor formunda "Kopma oldu mu?" (kesintisiz / yeni odada devam / tamamlanamadı; `interruption`). Kural: ilk 2 dk & 0-0 → baştan,
  sonrası kalan süre yeni odada, goller korunur; odayı terk eden hükmen. Tamamlanamayan maçta yetkili **Tekrar Oynatılsın** → bildirim
  silinir, `play_round+1` (erteleme hakkı düşmez); son haftada yok.
  **İtiraz:** onaylı sonuca C1/C2, haftası kapanana kadar (`lastPostedRound === report.round`) **İtiraz Et** (onay kartı ya da Maç Sonucu
  Bildir butonu) → form (tür, açıklama, 1-3 kanıt zorunlu) → onay kanalında "İtiraz #N · A vs B" thread'i (kaptanlar + yetkili rolü
  etiketli) → yetkili **Kabul: Onayı Geri Al** ya da **İtirazı Reddet**; bildirim başına tek açık itiraz (`disputes`); açık itiraz puan
  mesajlarında "⚖️ İtirazlı maç" satırı olarak görünür.
- **Saat ayarlama:** hafta paylaşılınca **saat ayarlama kanalına** "N. Hafta Saat Ayarlama Başladı" + Saat Ayarla butonu. Kaptan (C1/C2)
  bu hafta oynanacak maçlarını görür (önce ertelenen, sonra haftanın maçı). Saat Teklifi Gönder (20:00–02:00, 15 dk adım, 25 seçenek) →
  teklif kanala düşer, rakip kaptanlar etiketlenir → Kabul Et / Saat Teklifi Gönder / Hükmen Ver / Ertele (ertelenen maçta ve son haftada
  Ertele yok; Hükmen/Ertele'de "emin misin" adımı). **Sıra tabanlı:** teklif gönderen takım, rakip yanıtlayana (kabul / yeni teklif / hükmen /
  ertele) kadar o maçta hiçbir işlem yapamaz; teklif mesajındaki butonlar yalnızca rakip içindir. Takım başına 3 teklif; ikisi de biterse ilk tekliflerin ortası (15 dk'ya aşağı
  yuvarlanır). Kabul/ortası → **günün maçları kanalına** "A - B / Maç saati: 23:00" kartı. Süre: paylaşım gününün 20:00'si (TR); ilk
  teklif son 30 dk'da gelirse +30 dk (20:30). Sürede (her dakika kontrol): tek taraf teklif verdiyse cevapsız taraf hükmen 3-0 kaybeder
  (sonuç kanalına `( Hükmen )`), iki taraf da verdiyse ortası, teklif yoksa hiçbir şey (02:00'de mevcut 0-0 kuralı). Hükmen Ver → veren
  3-0 kaybeder. Ertele → `matches.play_round = round+1` (fikstür/tablo `round`'u kullanır; "bu haftanın maçı" `play_round`'a göre),
  günün maçlarına "ertelendi (X tarafından)", sıradaki hafta açılınca yeniden açılır, tekrar ertelenemez; o hafta iki maç → sonuç
  bildiriminde seçim butonu. Hafta kapanırken (02:00) hâlâ açık maçlar önce zorla karara bağlanır, sonra 0-0 kuralı. Saat ayarlama ve
  günün maçları kanalları lige özel (lig kartı → Kanallar).
  **Maç konuları (2026-09-20):** hafta açılınca saat kanalında her maç için "H{n} · A vs B" thread'i (`match_scheduling.thread_id`);
  teklif, erteleme talebi, rakip gelmedi ve kapanış mesajları oraya düşer ("DM'deki anlaşma geçersiz"). Hükmen/erteleme/süre doldu →
  arşiv; anlaşılan maç açık kalır. Hafta kapanınca hepsi arşivlenir. Konu açılamazsa (izin) kanala yazılır.
  **Erteleme talebi:** Ertele → rakibe sorulur (`postpone_requested_*`); Kabul → maç hemen ertelenir; Red ya da 1 saat cevapsız (ya da
  süre bitimi) → yine ertelenir. **Erteleme hakkı her durumda talebi AÇAN takımdan düşer** (kullanıcı kararı 2026-09-26;
  `resolveMutualPostpone` da `team_rights_used`'a yazar). Talep beklerken başka işlem yapılamaz.
  **Rakip gelmedi:** kesin saat (`kickoffAt` = süre günü 20:00 + dakika) + 10 dk sonra (TPL kural 1.4), sonuç bildirilmemişse kaptan paneli/konudan
  "Rakip Gelmedi" + oda ekran görüntüsü (zorunlu) → konuya kart (rakip "Geldik / İtiraz", yetkili "Hükmen Onayla / Reddet") →
  onayda rakip hükmen 3-0 (gelmeyenin hükmen hakkı düşer, `noshow_claims`). **Yetkili geri alma:** konunun kapanış mesajında "Hükmeni Geri Al" /
  "Ertelemeyi Geri Al" (hak iade, sonuç mesajı silinir; erteleme geri alma yalnızca asıl hafta açıkken).
  **Saat Ata (yetkili, TPL kural 2.1; 2026-09-20):** konunun açılış/kapanış mesajındaki "Saat Ata (yetkili)" → saat seçilir → durum
  `agreed` + `match_scheduling.staff_set=1` (kaptan teklifleri yerine geçer, bekleyen erteleme talebi düşer), günün maçlarına "(saat
  yetkili tarafından belirlendi)". Yalnızca bu haftanın açık/anlaşılmış/otomatik/teklifsiz-süresi-dolmuş, oynanmamış ve sonucu
  bildirilmemiş maçında; hükmen/ertelenmiş maçta önce Geri Al.
  **Telafi günü** (lig kartı, ana yönetici): sıradaki haftaya ertelenmiş maçlar bugüne geri alınır, saat ayarlaması ve konular yeniden
  açılır, sıradaki paylaşım +1 gün (`addMakeupDay`). **Yetkili araçları** (lig kartı): Saat Sürelerini Şimdi İşlet, Sıradaki Haftayı
  Şimdi At (onaylı), Krallığı Yeniden Hesapla.
- **İstatistik / Krallık:** her gün fikstürle birlikte (ve son paylaşımda) **krallık kanalına** biten haftanın ONAYLI sonuçlarından:
  Gol / Asist / CS Kralı (sezon toplamı, ilk 3; şablon: gri bar oyuncu, kırmızı bar takım, daire sayı), **Maçın Adamı** (haftanın en çok
  gol+asist+CS yapanı; eşitlikte gol → asist → CS; "Haftanın Oyuncusu" kartı şablonsuz koddan çizilir: logo.png başlıkta + filigran, profil resmi, mevki, takım logosu, gol/asist/CS kartları) ve **Haftanın Takımı**
  (mevki başına 2: ilk 4 sahada, 4 yedek soldaki şeritlerde; kaleci CS → gol → asist, diğerleri gol+asist+CS → gol → asist; mevkisiz ya da
  istatistiksiz oyuncu giremez). Veri yoksa görsel atılmaz. Çizim `src/istatistik/image.ts`.
  Onay bekleyen bildirimlerin istatistikleri o günün görsellerine girmez (sonuç sistemiyle aynı mantık). 4v4: takım ilk 4 + yedekler.
  **Kanallar (2026-09-20):** lig kartı → Kanallar → Krallık kanalları: krallık (zorunlu) + isteğe bağlı haftanın oyuncusu
  (`leagues.potw_channel_id`) ve haftanın takımı (`leagues.totw_channel_id`) kanalları (TPL'deki ayrı kanallar); boşsa hepsi krallık kanalına.
- **Transfer sistemi (kullanıcı spec'i 2026-09-20; migration 26):** lig kartında **Transfer Dönemini Başlat / Kapat** (ana yönetici;
  bekleyen ve aktif ligde; ligin **transfer kanalı** ayarlı olmalı — lig kartı → Kanallar → Transfer kanalları; fesih kanalı isteğe bağlı,
  boşsa transfer kanalı). Açılınca transfer kanalına takım rolleri etiketli, 3 butonlu mesaj (`leagues.transfer_open/transfer_message_id`):
  **Oyuncu Transfer Et** (C1/C2; Discord kişi seçici → kayıtlı ve **takımsız** oyuncu; takımı olan oyuncu transfer edilemez, önce
  feshedilmeli) → `transfers` (pending; oyuncu başına tek bekleyen; kadro mevcut+bekleyen ≤ 7) → kanala "X, A takımına transfer edildi"
  kartı: kaptan **Transferi İptal Et**, yetkili **Onayla / Reddet** (`isStaff`); onayda tek işlemde (hâlâ takımsız, kadro < 7) kadroya
  'player' girer ve takım rolü verilir. **Oyuncu Feshle** (C1/C2, kendi kadrosu, yalnızca 'player'; kaptan feshedilemez) ve **Kendini
  Feshle** (oyuncu, onay adımı; kaptanlar yapamaz) → `releases` (kadrodan çıkar), takım rolü alınır, fesih kanalına kart. Dönem
  kapanırken bekleyen transfer varsa kapanmaz (liste gösterilir); kapanınca açılış mesajının butonları kalkar, kapanış mesajı düşer.
  **Zorunlu transfer / zorunlu fesih** (yetkili paneli; yetki `takim-duzenle`; sezon içinde de, dönemden bağımsız): oyuncu + hedef takım
  (sezonun onaylı takımları); takımı varsa önce oradan zorunlu fesih (kaptan hariç), bekleyen talebi iptal, hedefe girer ('forced',
  onaylı); mesajlar kaynak/hedef takımın liginin fesih/transfer kanalına, takım ligde değilse yalnızca uyarı. Fesihte kadro 4'ün altına
  düşebilir (kartta ⚠️; kapatma kararı yetkilinin). Transfer edilebilir = bu sezon takımsız (feshedilmiş ya da hiç takımı olmamış).
- **Profiller (2026-09-20; "birebir Maçkolik"):** `/profil [oyuncu|isim]` ve `/takim [ad]` herkese açık; `isim`/`ad` otomatik tamamlama
  (dispatcher artık `isAutocomplete` yönlendirir; `SlashCommand.autocomplete?`). Düzen arsiv.mackolik.com sayfalarından: oyuncu →
  başlık (mevki : takım / lig, kayıt, "N KARİYER MAÇI"), "Lig N. Sezon İstatistikleri" (Maç Gol Asist CS Gol/M, G-B-M, maçın adamı,
  haftanın takımı), İstatistik — Sezon Bazında (+TOPLAM), Kulüp Kariyeri, Maçları (son 8), Transferler, Kariyer (sezon → takım),
  Kupalar/Ödüller; takım → başlık (lig, kaptanlar, kuruluş, kadro), Puan Durumu + Form (🟩🟨🟥), Maçlar (Sonuçlar/Fikstür, G/B/M),
  İstatistik (Maç Sonucu Oranları toplam/içerde/dışarda, gol/M, CS, hükmen, en farklı), Kadro (Poz/Ad/Maç/Gol/Asist/CS), Transfer
  (Gelen/Giden), Tarihçe (aynı `name_key` ile geçmiş sezon arşivleri, tüm zamanlar gol kralları). **"Maç" sayısı**: kadro listesi
  tutulmadığından oyuncu kadrodayken takımının oynadığı (played/forfeit) maçlar — kadro aralığı transfer/fesih tarihleriyle,
  maç tarihi `match_scheduling.deadline_at` (yoksa bildirim tarihi); kart altbilgisinde yazar. **Görünüm (2026-09-26):** tek PNG, Maçkolik sayfasına benzer
  açık tema (koyu üst şerit, beyaz başlık kartı + sağda piyasa değeri kutusu, başlık şeritli kutular/tablolar; Barlow fontu) + Rush/Ranked
  kutusu; `src/profil/image.ts`. Çizim hata verirse eski yazılı kartlar (`view.ts`) gönderilir. Kod: `src/profil/{data,image,view}.ts`.
- **Piyasa değeri (Transfermarkt usulü; kullanıcı isteği 2026-09-20):** SEZONLUK, istatistik bazlı, milyon € (`src/deger/value.ts`,
  saf formül; saklanmaz, her seferinde hesaplanır): taban 1,00 + maç 0,10 + galibiyet 0,15 / beraberlik 0,05 + mevkiye göre
  gol/asist/CS (FW 0,5/0,3/0,1 · OS 0,4/0,4/0,1 · DEF 0,4/0,3/0,3 · GK 0,5/0,4/0,6 · mevkisiz 0,4/0,3/0,3) + maçın adamı 0,50 +
  haftanın takımı 0,25 + sezon sonu (arşiv) şampiyonluk 1,00 ve her krallık 1,00; 0,05'e yuvarlanır, "12,50 M €". Gösterim:
  /profil başlığı ("Piyasa Değeri", en yüksek) + "Piyasa Değeri (sezonluk)" alanı (sezon → değer + güncel sezonun kalem kalem hesabı),
  /takim başlığı "P.Değeri" (kadro toplamı) + kadro tablosunda Değer sütunu, `/degerler` (sezonun en değerli 25 oyuncusu; bu sezon
  takımı olanlar), kural kartında formül satırı. Değer sezon içinde düşmez (ceza yok).
- **ELO ve Ranked — İKİ AYRI SİSTEM (kullanıcı kararı 2026-09-21: "rank başka, elo başka; rank sonuç başka, elo sonuç başka";
  migration 27 + 28):** `src/elo/{rating,view,flow}.ts`, `src/db/elo.ts`, `components/elo.ts` (prefix `elo`, iki sistemi de taşır).
  `EloSystem = elo | ranked` (`SYSTEMS`, `systemOf(mode)`): **ELO** = `rush` (solo kuyruk 4v4), **Ranked** = `r1v1..r4v4` (FACEIT usulü
  lobi eşleşmesi). Ayrı olanlar: kanallar (ELO: Rush kuyruk / ELO maç / ELO sonuç / ELO liderlik; Ranked: lobi / Ranked maç / Ranked
  sonuç / Ranked liderlik — `guild_settings.elo_*` ve `ranked_*`), sonuç kartları, liderlik mesajları (`elo_leaderboard_message_id`,
  `ranked_leaderboard_message_id`), cezalar (`elo_penalties.system/mode`; yasak yalnızca o sistemde), sezon sıfırlama
  (`elo_season_archive.system`), bugünkü maç sayacı (**günlük maç sınırı YOK** — kullanıcı kararı 2026-09-26: eski ELO botunun premium kısıtıydı, bizde yok), kartlar (`/elo` yalnızca Rush, `/rank` yalnızca Ranked), yetkili paneli satırları
  (ELO: Panellerini Kur / Ceza / Sezonunu Sıfırla; Ranked: aynı üçlü). Ranked metinlerinde "ELO" denmez (puan / seviye). Ortak: puan
  formülü (**puan ORTAK** — kullanıcı kararı 2026-09-26 "elo ve rank puanı aynı, eş ilerler": tek satır `elo_ratings` mode=`RATING_MODE` ('rush'),
  migration 31 eskileri arşivleyip sıfırladı; herkes **1000**; gerçek Elo, takım ortalaması, K=32, ilk 10 maç K=48, en az ±1; seviye
  Lv1–Lv10 `LEVEL_THRESHOLDS`), maç konusu/sonuç onay akışı ve "oyuncu aynı anda tek kuyruk / lobi / açık maç" kuralı (iki sistemde
  birden maç oynanamaz; `checkEligible`). Kanal boşsa ilgili özellik kapalı.
  **Rush (ELO):** yetkili paneli → **ELO Panellerini Kur** (ana yönetici) → Rush kuyruk kanalına sabit mesaj
  (Kaleci / Hücum olarak gir, çık; canlı liste; `guild_settings.elo_queue_message_id`). 8 kişi + tam 2 kaleci → `balancedTeams`
  (her takımda 1 kaleci, puan ortalaması en yakın) → ELO maç kanalında "Rush · Maç #N" konusu: takımlar, rastgele oda kurucu (odayı `HOST_SETUP_MIN` 5 dk
  içinde kurmak zorunda, kurmazsa yetkili Ceza verir), oda adı maça özel **TYL #N**, şifre rastgele 3 hane (açık maçlarda tekrar etmez,
  `elo_matches.room_password`), 10 dk lobi, süre `MODES[mode]` (ELO 7 dk tek yarı; Ranked 1v1 2×3, 2v2 2×4, 3v3 2×5, 4v4 2×7), altın gol.
  Kullanıcı arayüzünde "Rush" adı yok, yalnızca **ELO** (iç anahtar `rush` kaldı). Kuyruk: kaleci olarak giren sıradan çıkmadan hücuma
  geçemez (tersi de); 8 kişi doluyken (1 kaleci + 7 hücum) gelen kaleci son giren hücumu çıkarıp yerine girer. **Sonuç Bildir** (maçtaki oyuncu; skor + SS zorunlu, beraberlik yok) → onay
  kartı: **Onayla / İtiraz** (maçtaki oyuncular), **Kesinleştir Kırmızı/Mavi** ve **Maçı İptal Et** (yetkili). Bildirenin rakibinden
  2 onay ya da 10 dk itirazsız → otomatik kesinleşir (scheduler `runEloTicks`, her dakika); itiraz varsa yalnızca yetkili karar verir.
  Kesinleşince puanlar tek işlemde (`elo_match_players.rating_before/after`, seri, en iyi), sonuç kartı (SS'li) konuya + SİSTEMİN sonuç
  kanalına, konu arşivlenir (Ranked/Hazırlık konusu 10 sn sonra silinir — kullanıcı kararı 2026-10-06; iptalde de), sistemin liderlik tablosu yenilenir (ELO: Rush ilk 15; Ranked: mod başına ilk 10). Kuyrukta 60 dk
  hareketsiz → düşer. **Ranked:** yetkili paneli → **Ranked Panellerini Kur** → Ranked lobi kanalındaki panel → 1v1/2v2/3v3/4v4
  **Lobi Kur** (**1v1/2v2/3v3 rekabetçi**; **4v4 = "Hazırlık Maçı"**, kullanıcı kararı 2026-10-05: **PUANSIZ** — `isRated`, `finalizeEloMatch`
  puan/maç sayısı yazmaz — ve **tek kendi kanalından** yürür: `guild_settings.scrim_channel_id` (migration 35; Kanal Ayarla → Ranked'ın 5.
  alanı) panel (`scrimMessageId`), lobi kartları, maç konuları, sonuç; Ranked panelinde/liderliğinde/`/rank` son maçlarında yok; `SCRIM_MODE`
  = `r4v4`, `modeChannels`/`lobbyChannelOf`; lobi/eşleşme/yasak Ranked ile ortak) → form (takım arkadaşları kişi seçici; 1v1 davetsiz, hemen arar) → lobi kartı (Kabul Et · Eşleşme Ara [lider, herkes
  kabul edince] · Aramayı Durdur · Ayrıl/Kapat) → `searching` lobiler aynı modda puan farkı aralığında (150, dakikada +100, en fazla
  1000) en yakın çiftle eşleşir (`tryMatchParties`; anında + her dakika) → Ranked maç kanalında konu, aynı maç akışı (lobi lideri host);
  kesinleşince/iptalde lobiler kapanır. **Cezalar:** **ELO Ceza** (oyuncu, puan [Rush], kuyruğa girme yasağı [saat bazlı], sebep) → ELO sonuç
  kanalına kart, yasaklı Rush kuyruğuna giremez/düşer; **Ranked Ceza** (oyuncu, **mod**, puan [o mod], eşleşme arama yasağı, sebep) → Ranked
  sonuç kanalına kart, yasaklı lobi kuramaz/davet edilemez, açık lobisi dağılır. **ELO / Ranked Sezonunu Sıfırla** (ana yönetici,
  onay adımı): yalnızca o sistemin modları arşivlenir ve 1000'e döner. Yasak süreleri **saat** bazlı (`banHours`; `BAN_OPTIONS`: 1 saat,
  6 saat, 1/3/7 gün) — odaya gelmeyene kısa "eşleşme arayamama" cezası verilebilsin diye. Eşleşme sonrası odaya gelme süresi
  `SHOW_UP_MIN` (10 dk) maç kartında ve kural kartında yazar. `/elo` ve `/rank` kartları; kural kartında ELO, Ranked ve Hazırlık Maçı bölümleri.
  **Profillerde rekabet:** `/profil` başlığında en iyi puan, "⚡ Rekabet — Rush / Ranked" alanında oynanmış modlar (puan, seviye, sıra,
  G-M, en yüksek); `/takim` kadro bölümünde "⚡ Rush (ELO)" özeti (kadro ortalaması, en yüksek oyuncu).

- **ELO / Ranked bu sezon KAPALI + yeni Hazırlık Maçı (kullanıcı kararı 2026-10-08):** `src/elo/season.ts` `ELO_RANKED_ACTIVE = false`
  (kod/veri silinmedi): /elo /rank kaydedilmez, eski ELO/Ranked butonları "bu sezon kapalı" der (yalnızca yetkili İptal çalışır), ELO
  döngüsü çalışmaz, yetkili paneli / Kanal Ayarla / kurulum / kural kartı / profil ELO göstermez. Yukarıdaki 4v4 "Hazırlık Maçı" lobisi
  yerine **yeni sistem** (`src/hazirlik/`, `src/db/hazirlik.ts`, `components/hazirlik.ts` prefix `hz`, migration 37): lobi yok; hazırlık
  kanalındaki panelde **Rakip Ara** → takım adı → arama mesajı (görsel, **TYL HZ** rolü etiketli — `/ayar hazirlik-rol`, panelde 🔔 al/bırak).
  İkinci arayan en eski bekleyenle eşleşir (kişi ve takım adı başına tek arama, 60 dk sonra düşer) → hazırlık kanalına eşleşme görseli +
  ondan alt başlık, sohbet kanalına yazı (Kanal Ayarla → Hazırlık Maçı: kanal + sohbet), iki tarafa DM. Oda `TYL HZ #N`, ilk arayan kurar;
  **2 haneli şifre yalnızca DM'de** (DM kapalıysa konudaki Şifreyi Göster). Puan/sonuç yok; **Maç Bitti** (ya da 3 saat) → konu silinir.
- **1v1 turnuva (kullanıcı isteği 2026-10-09; migration 38; `src/turnuva/`, `src/db/turnuva.ts`, `components/turnuva.ts` prefix `tv`):**
  yetkili paneli → **1v1 Turnuva** (ana yönetici) → ad + başvuru / fikstür / maç kanalı; başvuru kanalına görsel panel (Başvur /
  Başvurumu Geri Çek; başvuru sayısı panelde). Veritabanında olan direkt katılır, olmayana yalnızca **isim + ID** formu (mevki yok)
  → `insertApproved` + `welcomeAddedPlayer` (takım başvurusuyla aynı giriş). Başvuruları Kapat → Kurayı Çek ve Başlat (geri alınamaz):
  rastgele, tek eleme, tek maç 2×3 dk, beraberlik yok; turdaki oyuncu sayısı tekse yalnızca **1 oyuncu bay** geçer (kullanıcı kararı 2026-10-11: "57 kişide 56 oynasın, 1 bay"; 1. turda kurada rastgele, sonraki turlarda henüz bay geçmemiş en sondaki galip).
  3.lük maçı yok (yarı finalde elenenler 3.-4.). Fikstür kanalına tur fikstürü görseli (sonuçla düzenlenir; 16 maç/görsel) + canlı eleme
  ağacı (≤ 64 oyuncu) + şampiyon görseli. Her maça maç kanalında alt başlık (iki oyuncu etiketli, saati yazışarak ayarlarlar; lig saat
  ayarlama sistemi YOK). Sonuç: oyuncu **Sonucu Bildir** → bildirenin rakibi ya da yetkili **Onayla**; rakip itiraz edip kendi skorunu
  bildirebilir; yetkili **Skoru Yaz** / **Hükmen**. Kesinleşen sonuç geri alınmaz; tur bitince sıradaki tur kendiliğinden açılır. **Kurayı Sıfırla** (kart, 1. turda ve kesin maç yokken; 2026-10-11): maçlar/konular/fikstür/ağaç silinir, turnuva kapalıya döner. **Oyuncu Değiştir** (kart, kura öncesi): çıkan oyun ID'si/isimle yazılır (sunucudan çıkmış olabilir), giren kişi seçiciyle (kaydı yoksa isim + ID ile açılır). **Sonuç Düzelt** (kart, ana yönetici; 2026-10-16 — yarı finalde yanlış galip seçilmişti): bu turun ya da bir önceki turun kesin maçı (galibin sonraki maçı oynanmadıysa) skorla ya da hükmenle yeniden kararlanır; galip değişirse sonraki maçta eski galibin yerine girer, o maç sıfırlanır, eski konusu silinip yenisi açılır (`correctResult`).
  Profil (kullanıcı kararı 2026-10-09: ayrı bölüm YOK): kesinleşen turnuva maçları "Maçları" tablosunda ("1V1 Turnuvası · YF", profil sahibi solda, G/A/CS yok — 1v1'de istatistik olmaz), derece Kupalar / Ödüller'de ("Turnuva Şampiyonluğu / İkinciliği / 3.-4." — 1v1 yazmaz, ileride başka turnuvalar da sayılsın diye; yalnızca varsa); derece saklanmaz, maçlardan hesaplanır. /kurulum turnuva kanalı açmaz.
- **Kayıt Sil (yetkili paneli, yetki `oyuncu-duzenle`, 2026-10-09; `src/kayit/remove.ts`, `components/kayitsil.ts` prefix `kayitsil`):**
  üye seç → kırmızı "Evet, kaydı sil" → kayıt `rejected` olur (satır silinmez, eski maç/istatistik durur; hesap ve oyun ID'si serbest),
  açık turnuva başvurusu ve bekleyen isim/ID talebi silinir, kayıtlı rolü alınır, ID kartı silinir, log kanalına kayıt. Bu sezon
  takımdaki oyuncu (önce Zorunlu Fesih; kaptan önce kadrodan), bekleyen transferi ya da kurası çekilmiş turnuvası olan silinemez.
- **/oyuncular (yetkili, 2026-10-09; `src/kayit/export.ts`):** veritabanındaki onaylı oyuncuların listesi (isim, oyun ID, mevki, takım,
  Discord) kişiye özel kartta ilk 25 + tamamı `kayitli-oyuncular.csv` dosyası.
- **/duyuru-dm (ana yönetici, 2026-10-09; `src/duyuru/dm.ts`, prefix `dmd`):** kanaldaki mesajın linki + hedef (kayıtlı oyuncular /
  sunucudaki herkes — REST üye listesi, Server Members Intent gerekir) → önizleme + "Evet, gönder" → Discord "ilet" ile DM, 3 sn arayla
  (spam riski; kullanıcıya anlatıldı). **KAPALI (kullanıcı kararı 2026-10-09 "komple durdur"):** `DUYURU_DM_ACTIVE = false` — komut kaydedilmez, eski "Evet, gönder" butonu başlatmaz; kod duruyor. **Fren:** Discord 40003/20026 derse ya da arka arkaya 20 kişiye gitmezse durur, kalan sayıyı söyler. Gönderim bellekte; restart yarıda keser. Özet log kanalına.
- **Sunucu kurulumu (kullanıcı isteği 2026-10-04; `src/kurulum/`, `/kurulum [lig]`):** sunucu sahibi / Yönetici. Önce önizleme
  (➕ açılacak · 🔗 bağlanacak · ✔️ zaten ayarlı · 🖼️ panel), **Onayla** ile: sunucu rolünü AÇMAZ (sunucuda var; ayar boşsa Yetkili/Kaptan/Kayıtlı Oyuncu adlı role bağlanır, yoksa uyarır; tek istisna bota özgü **TYL HZ** — yoksa açılır, 2026-10-08), kanallar,
  bot ayarları, paneller (kural kartı, kayıt/takım afişi + paneli, yetkili paneli, ELO kuyruğu, Ranked paneli, liderlikler). Adlar TYL
  sunucusunun düzeninde (kategori "⚛ | Ad", kanal "emoji・kelime・kelime"; kullanıcının kanal listesi): ⚛ | Önemli, Başvuru, Üst Yetkili
  (gizli), ELO, Ranked; her bitmemiş lig/kupa "⚛ | <ad>". Hiçbir şey silinmez/değiştirilmez; ayarda olmayan ama aynı adlı (emoji/ayraç
  yok sayılır, `aliases`) kanal/rol varsa ona bağlanır; tekrar çalıştırılabilir. Lig kanalı önce ligin kategorisinde (ad sonu yeter:
  "yl-fikstür"), yoksa sunucuda tek aynı adlı kanal (ör. transfer/fesh) aranır. Lig kataloğuna eklenen yeni kanallar (hak kanalları) da
  açılır. `lig:` henüz oluşturulmamış ligin kanallarını açar (bağlamaz). Kanal adları `kurulum/plan.ts`.
  **İzinler (kullanıcı isteği 2026-10-05; `kurulum/perms.ts`):** lig, kupa, ELO ve Ranked kanallarını yalnızca Kayıtlı Oyuncu (+ yetkili)
  görür; Önemli/Başvuru herkese açık; Üst Yetkili yalnızca yetkili. Kanallara yalnızca bot ve yetkili yazar, `threads` kanallarında
  (saat ayarlama, sonuç onay, ELO/Ranked maç) oyuncu konuda yazar. Var olan kanalda yalnızca @everyone / Kayıtlı Oyuncu / Yetkili / bot
  hedeflerinin yalnızca bu bitleri eksikse yazılır (`permissionOverwrites.edit`); önizlemede 🔒. Kayıtlı Oyuncu rolü yoksa gizlenmez.
  **Takım rolü logoları (kullanıcı isteği 2026-10-05, sunucu Boost'lu):** bu sezonun onaylı takımlarından rolü duran ama simgesi (resim/emoji)
  olmayanlara logo rol simgesi olarak eklenir (`teamIconTodos`; önizlemede 🎨); simgeli role dokunulmaz; RoleIcons yoksa adım yok.
  Ranked kategorisinde `🤝・hazırlık・maçı` (Hazırlık Maçı kanalı + paneli; konularda oyuncu yazar). Hazırlık kategorisinde ayrıca sohbet: sunucuda "sohbet" adlı kanal varsa ona bağlanır (izinlerine dokunulmaz), yoksa `💬・hazırlık・sohbet` açılır (oyuncular yazar).
- **Demo lig (kullanıcı isteği 2026-09-26; migration 30; `src/demo/`, `/demo`):** ana yönetici `/demo` → rol seç (ör. player) → rolün
  kaydı OLMAYAN üyelerinden 48 kişi kayıtlı sayılır (kayıtlı rolü, profil resmi, mevki), koddan çizilmiş armalarla 8 takım BEKLEYEN başvuru
  olur (`demo/art.ts`). Sonra olağan akış: `/basvuru kapat` → Onayla → Lig Ayarla → başlat. **Oynat** (hız 3/6/12 sn adım, isteğe bağlı
  profil kanalı) → `engine.ts` her adımda gerçek fonksiyonlarla bir kaptan/yetkili/oyuncu hamlesi yapar (teklif, karşı teklif, kabul,
  erteleme talebi kabul/red, sonuç + sahte ekran görüntüsü, istatistik, rakip teyidi, bot onayı), hafta bitince `postNow`+`runDuePosts`;
  lig `next_post_at` 2099'da tutulur (02:00 döngüsü atmasın; Duraklat normal takvime döndürür). Arada Rush kuyruğu ve 2v2/3v3/4v4 lobileri.
  Hafta sonu profil kanalına haftanın oyuncusu + takım profili; sezon sonunda otomatik arşiv. **Demo sürerken etiket yok**
  (`client.options.allowedMentions = {parse: []}`) ve demo oyuncularına DM yok. **Temizle**: demo rolleri/emojileri, kayıtlı/kaptan rolü,
  demo ligi/takımları/kayıtları ve Rush/Ranked verisi silinir; demo sürerken (hazırlandı/oynuyor/duraklatıldı) botun
  kanallara attığı mesajlar ve açtığı konular da silinir (2026-10-03; `demo/messages.ts` REST `post`'u sarıp `demo_messages`a yazar, migration 33;
  etkileşim cevapları, DM'ler ve sabit paneller — kural kartı, ELO kuyruğu, Ranked paneli, liderlikler — kalır). Durum DB'de; restart'ta kaldığı yerden sürer.
- **Kupalar (kullanıcı isteği 2026-10-03; migration 34; `src/kupa/`, `src/gorsel/kupa.ts`, `components/kupa.ts`):** sezon başına
  UCL / UEL / UKL (`cups` UNIQUE season+kind), ligler bitince oynanır. Yetkili paneli → **Kupa Ayarla**: takımlar lig lig seçilir
  (`cup_teams.source_league_id` — ileride lig seviyeleri buna dayanacak; takım sezonda tek kupada), format (grup sayısı × boyu, grup tek
  maç / rövanşlı, her gruptan ilk K + en iyi (K+1).'lerden E; toplam 2/4/8/16), kanallar, kura, başlat. **Maçlar lig motorunda**
  (kullanıcı kararı 2026-10-03 "kaptan bildirir"): her kupanın arkasında bir `leagues` satırı (`leagues.cup_id`; lig listelerinde
  görünmez, `league_teams`'e takım yazılmaz → takım aynı anda ligde ve kupada olabilir; `activeCompetitionsForTeam`), maçlar `matches`
  (hafta = kupa günü), kupaya özel bilgi `cup_match_info` (aşama, grup, eşleşme, ayak, yetkili seçimi). Böylece 02:00 döngüsü, saat ayarlama,
  maç konuları, kaptan bildirimi, rakip teyidi, yetkili onayı, sonuç kanalı, hükmen/itiraz aynen çalışır; kupada krallık ve hükmen
  birikimi kartı yok, elemede erteleme yok, görsel çipleri "N. HAFTA" yerine aşama (`kupa/label.ts`). **Kanallar kupaya özel**
  (kullanıcı 2026-10-03 "her kupa için ayrı kanal"): fikstür, tablo (canlı gruplar + eleme ağacı, tek mesaj), isteğe bağlı duyuru
  (şampiyon), sonuç onay, sonuçlar, saat ayarlama, günün maçları. Grup sıralaması lig tablosuyla aynı; gruplar arası puan → averaj → gol.
  Eleme kurası: üst torba alt torbayla, aynı gruptan eşleşme yok, rövanş üst torbadakinin evinde; sonraki turlar ağaçtan. Eleme rövanşlı
  (1. maç bir gün, rövanş ertesi gün; toplam), final tek maç. **Penaltı yok** (kullanıcı 2026-10-03: "altın gol"): eşleşmeyi
  bitiren maçta toplamı eşitleyen skor bildirilemez/düzeltilemez/onaylanamaz (`cupGoldenGoalProblem`); yalnızca o maç bildirilmeyip (0-0)
  ya da hükmenle eşitlik kalırsa yetkili kupa kartından **Turu Geçeni Seç** (`cup_match_info.winner_team_id`). Tur geçişleri butonla
  (Eleme Kurasını Çek / Sonraki Turu Başlat / Kupayı Bitir); tur bitince günlük paylaşım durur, yeni tur açılınca sıradaki 02:00'de sürer.
  Kupa maç istatistikleri profil/değer hesabına da girer (bilinen yan etki; kullanıcıya bildirildi).
- **FIFA tarzı oyuncu kartı (kullanıcı isteği 2026-10-05; yol haritası 2. madde; `src/kart/`, `src/gorsel/kart.ts`, `/kart [oyuncu|isim]`):**
  herkese açık; kart saklanmaz, her açılışta bu sezonun onaylı maçlarından hesaplanır (profil ile aynı maç sayımı). Altı özellik
  GOL/AST/SAV/FRM/ETK/TEC (0-99; az maçta 50'ye çekilir), genel = mevkiye göre ağırlıklı ortalama; derece Bronz < 60, Gümüş 60-74,
  Altın 75-84, Elit 85+ (kırmızı-siyah). Fotoğraf Discord avatarı (kayıttaki ekran görüntüsü kullanılmaz). Formül `kart/rating.ts`.
- **Sezon sonu görselleri (2026-09-26, `src/gorsel/sezon.ts`):** lig kapatılınca puan kanalına şampiyon (logo, karne, kadro G/A/CS, tebrik)
  + sezon ödülleri (kürsü, krallar, sezonun takımı, en çok maçın adamı) + final tablo; duyuru kanalına şampiyon görseli ve tebrik
  (takım rolü + kaptanlar etiketli). Çizilemezse eski yazılı özet.

## Sunucu (2026-09-18'den itibaren bot burada çalışır)

- Windows Server 2025 (Evaluation), Türkiye; Discord erişimi "GoodbyeDPI" Windows servisi ile. Erişim: SSH, `Administrator@94.154.34.236`,
  anahtar Windows PC'de `~/.ssh/tpl_bot_ed25519` (şifreyle giriş kapalı). Ayrıntı ve sık işler: `deploy/README.md`.
- Push → sunucu her dakika `main`'i çeker ve botu yeniden başlatır (`deploy/deploy.ps1`). Yerelde botu **başlatma**; test için `seed:test` + ayrı test sunucusu gerekir.
- Bot hesabı / sunucu değişimi (token, guild id): kullanıcı sunucuda `deploy/switch-bot.ps1` çalıştırır (değerleri kendisi girer;
  Claude .env değerlerini görmez/yazmaz). Script token'ı yazmadan önce Discord'a doğrulatır, client id'yi token'dan bulur, bot sunucuda
  değilse davet linkiyle bekler, finally'de botu her durumda geri başlatır. Komut kaydı guild'e özeldir; yeni sunucuda tüm ayarlar
  (roller, kanallar, paneller) yeniden yapılır. Token/ayar hatasında bot çıkış kodu **78** döner; `run-bot.cmd` bu kodda 5 dk bekler.
- Veri sunucuda `C:\tpl-bot\data`, günlük yedek `C:\tpl-bot\backups`. Loglar: `C:\tpl-bot\data\logs\bot.log`, `C:\tpl-bot\logs\deploy.log`.
- **DNS tuzağı (2026-09-26 yaşandı):** GoodbyeDPI `--dns-addr 77.88.8.8 --dns-port 1253` ile tüm DNS'i yönlendiriyordu; o üst sunucu
  ölünce sunucuda DNS tamamen durdu (git fetch 128, Discord "internal network error"). Çözüm: servis parametreleri `-5 --set-ttl 5`
  olarak değiştirildi (DNS yönlendirmesi yok, DPI atlatma duruyor). Ayrıntı ve teşhis komutları: `deploy/README.md`.
- Bilinen risk: Windows "Evaluation" lisansı süreli (kalan süre sorgulanamadı); dolarsa sunucu saatte bir kapanır.

## Durum

Git geçmişi ve README güncel kaynaktır. Açık kalemler: Görev 3 (takım başvurusu) 8-16 adımları ve Görev 4-7'nin Discord canlı
testleri gerçek hesap/takım ister (test takımları `seed:test` ile). Maç sonucu ve sonuç formatı canlı doğrulandı (2026-09-18/19).
Saat ayarlama sistemi kodlandı; canlı doğrulama bekliyor. Bilinen küçük borç: beklenen hatalarda log'a tam stack yazılıyor.
