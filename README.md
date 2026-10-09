# LİG BOTU

Mamoball **TYL** (Türkiye Yüceler Ligi) için Discord yönetim botu.

## Gereksinimler

- Node.js 24 (LTS) — `node --version`
- Bağımlılıklar: `npm install`

## Kurulum

1. `.env.example` dosyasını `.env` adıyla kopyala ve değerleri doldur (token, uygulama ID, sunucu ID).
2. Komutları Discord sunucusuna kaydet (komut listesi değiştiğinde tekrar çalıştırılır): `deploy.cmd` dosyasına çift tıkla
   (veya terminalde `npm run deploy`).
3. Botu başlat: `bot.cmd` dosyasına çift tıkla (veya terminalde `npm start`).
   Durdurmak için pencerede `Ctrl+C`.

Not: Windows PowerShell'de `npm` komutu "running scripts is disabled" hatası verirse `.cmd` dosyalarını kullan;
bunlar sistem ayarı değiştirmeden çalışır. Sunucu değiştirildiğinde (`DISCORD_GUILD_ID`) komutları yeniden kaydet.

## Komutlar (yalnızca "Sunucuyu Yönet" yetkisi olanlara görünür)

- `/durum` — botun ayakta olduğunu, gecikmeyi ve veritabanı sağlığını gösterir.
- `/ayar yetkili-rol | kayitli-rol | kaptan-rol | goster` — yetkili rolü, kayıtlı oyuncu rolü, kaptan rolü; `goster` kanalları da listeler.
  Sunucu geneli kanallar (yetkili, log, ID, kurallar) yetkili panelindeki **Kanal Ayarla** formundan; maç, krallık ve duyuru kanalları
  her ligin kartındaki **Kanallar** butonundan seçilir (her ligin kendi kategorisi/kanalları vardır).
- `/panel kayit` — bulunulan kanala "Lige Kayıt Ol" butonu.
- `/panel takim` — bulunulan kanala "Takım Başvurusu Yap" / "Başvurumu Düzenle" butonları.
- `/panel mac` — bulunulan kanala "Maç Sonucu Bildir" butonu (haftalık fikstür mesajında da bulunur).
- `/panel yetkili` — bulunulan kanala yetkili paneli (Oyuncu İsim/ID Güncelle, Takım Kadrosu Düzenle, Takım Adı / Logo, Lig Ayarla,
  Kupa Ayarla, Yetki Yönet, Yetkili Listesi, Kanal Ayarla, Kural Kartı, Zorunlu Transfer, Zorunlu Fesih).
- `/ayar ana-yonetici ekle|cikar kullanici:@...` — bot yetkisi dağıtabilen kişiler. Sunucu sahibi ve mevcut ana yöneticiler
  kullanır; sunucuda **henüz ana yönetici yoksa** "Yönetici" izni olan biri ilkini atayabilir (ilk kurulum), sonra bu kapı kapanır.
- `/profil [oyuncu:@kişi | isim:<ara>]` — oyuncu profili (Maçkolik düzeni): piyasa değeri, **Rush/Ranked puanları**, sezon istatistikleri, sezon bazında tablo, son
  maçlar, transferler, kariyer, ödüller. Herkes kullanabilir; `isim` otomatik tamamlar.
- `/takim [ad:<ara>]` — takım profili: puan durumu ve form, maçlar, istatistik (içerde/dışarda oranları), kadro (değerli), transfer, tarihçe.
- `/elo [oyuncu:@kişi]` — ELO (Rush) kartı: puan, seviye (Lv1–10), sıra, G-M, seri, son Rush maçları.
- `/rank [oyuncu:@kişi]` — Ranked kartı: 1v1–4v4 puanları, seviye, sıra, G-M, seri, son Ranked maçları (ELO'dan ayrı sistem).
- `/degerler` — sezonun en değerli 25 oyuncusu. **Piyasa değeri** (Transfermarkt usulü, sezonluk, M €): taban 1,00 + maç 0,10 +
  galibiyet 0,15 / beraberlik 0,05 + mevkiye göre gol/asist/CS + maçın adamı 0,50 + haftanın takımı 0,25 + sezon sonu şampiyonluk ve
  krallık 1,00. Profilde sezon sezon değer ve hesap, takım profilinde kadro toplamı (P.Değeri).
- `/basvuru ac sezon:<n>` — sezonu (yoksa) oluşturur ve takım başvurularını açar.
- `/basvuru kapat` — başvuruları kapatır; bekleyenlerin tümü yetkili kanalına Onayla/Reddet ile düşer.
- `/basvuru durum` — açık/kapalı durumu ve takım listesi.

## Akışlar

- **Oyuncu kaydı:** buton → form (isim, `#ID`, mevki GK/DEF/OS/FW, profil resmi) → yetkili kanalı → Onayla (kayıtlı rolü + takma ad =
  oyun içi isim + ID kanalına profil resmi/isim/ID/mevki kartı) / Reddet (sebep DM). Mevki yetkili panelinden de güncellenir.
- **Takım başvurusu:** başvurular açıkken C1/C2 kaptan tek formla (ad, logo, C1, C2, 2-5 oyuncu) başvurur ve düzenleyebilir;
  herkes kayıtlı olmalı, bir oyuncu bir takımda. Logo PNG/JPG; 256 KB'tan (Discord rol ikonu sınırı) büyükse bot kaydederken küçültür (en fazla 10 MB yüklenir).
  Kapanışta yetkili onayı; onayda takım adında rol oluşturulur, logo rol ikonu yapılır (sunucu Boost 2+ ise; değilse rol
  logosuz kalır ve uyarı düşer), rol kadroya verilir, C1/C2'ye `/ayar kaptan-rol` ile ayarlanan kaptan rolü verilir.
- **Denetim kaydı:** yetkililerin bir şeyi değiştiren her işlemi (onay/red, başvuru aç/kapat, ayar, panel, yetki) **Kanal Ayarla** ile
  seçilen log kanalına kart olarak düşer. Kanal ayarlı değilse yalnızca `data/logs/bot.log` dosyasına yazılır.
- **Bot yetkileri:** kişiye verilir (role değil). Ana yönetici = sunucu sahibi + `/ayar ana-yonetici ekle` ile eklenenler;
  yetki dağıtır ve tüm yetkilere sahiptir. Diğer yetkililer yalnızca yetkili panelindeki **Yetki Yönet** ile verilen yetkileri
  kullanabilir. Kayıt/takım onay-red yetkisi eskisi gibi yetkili rolü ("Sunucuyu Yönet" dahil) ile çalışır.
- **Oyuncu isim/ID güncelleme (yetkili):** panelden oyuncu seçilir, yeni isim ve/veya ID girilir (boş bırakılan değişmez).
  Kayıt kuralları ve ID tekilliği aynen geçerli; isim değiştiyse takma ad, her durumda ID kanalındaki kart güncellenir.
  Yalnızca onaylı oyuncular.
- **Kural kartı (ana yönetici):** panelden **Kural Kartı** → kurallar kanalına **2 sabit mesaj, 8 bölüm** halinde atılır (her basışta
  eskiler silinip baştan gönderilir ve sabitlenir): takvim · saat ayarlama/erteleme/hükmen · maç sonucu/kanıt/itiraz · puan-ödül-değer ·
  kayıt-kadro-transfer · oyun kuralları (4v4, 7+7 dk, 3 P, 3 kişi/5 gol, KK, kanıt) · ELO ve Ranked · disiplin skalası. Süre ve sayılar
  koddan gelir, kural değişince kart yenilenir.
- **Takım adı / logo (yetkili):** panelden **Takım Adı / Logo** → takım seçilir → yeni ad ve isteğe bağlı yeni logo. Onaylı takımda
  rol adı/ikonu ve sonuç emojisi yenilenir, yetkili kanalındaki kart güncellenir ve takımın liginin **duyuru kanalına** (lig kartı →
  Kanallar, isteğe bağlı) "X takım adını ve logosunu Y olarak güncellemiştir" duyurusu düşer (kaptanlar etiketli, logo ekli). Aynı
  kanala Takım Geçir ("X yerine Y lige dahil olmuştur") ve lig başlarken "N. Sezon Takımları" listesi de düşer.
- **Takım kadrosu düzenleme (yetkili):** panelden mevcut sezonun takımı seçilir (bekleyen veya onaylı), C1/C2/oyuncular
  mevcut kadroyla dolu gelen formda değiştirilir. Kadro kuralları aynen ("gönderen kaptan olmalı" hariç). Onaylı takımda
  takım rolü çıkanlardan alınır, girenlere verilir; kaptan rolü kaptanlığa göre eklenir/alınır. Ad ve logo buradan değişmez.
  Seçim listesi en fazla 25 takım gösterir.
- **Lig (ana yönetici):** panelden **Lig Ayarla** → lig listesi; **Lig Oluştur** formu: ad, takım sayısı, takımlar (sezonun onaylı ve
  boşta takımları; her seçeneğin altında kadrosu), fikstür kanalı, puan durumu kanalı. Lig "bekliyor" olarak kaydolur; listeden seçilip
  kartında takımlar/kadrolar görülür, **Düzenle** ile takımlar ve fikstür/puan kanalları değiştirilir (yalnızca bekleyen ligde).
  **Kanallar** (bekleyen ve aktif ligde): ligin maç sonuç onay, maç sonuçları, saat ayarlama, günün maçları, duyuru (isteğe bağlı) ve
  krallık, haftanın oyuncusu/takımı (isteğe bağlı) kanalları — her lig kendi kategorisindeki kanalları kullanır; zorunlu kanallar
  ayarlanmadan lig başlatılamaz. Bir takım sezonda tek ligde; lig adı sezonda tekil. Sezonda birden çok lig olabilir (1. Lig, 2. Lig…). Her takımın devre başına 3 hükmen, 3 erteleme hakkı vardır (saat ayarlamadaki Hükmen Ver / Ertele).
- **Kupa (UCL / UEL / UKL):** panelden **Kupa Ayarla** → kupa seç → **Takım Seç** (önce lig, sonra o ligin takımları; takımın
  geldiği lig kaydedilir; takım sezonda tek kupada) → **Format** (grup sayısı, grup başına takım, grup maçları tek maç / rövanşlı,
  her gruptan çıkan, en iyi sıradakilerden çıkan; toplam 2/4/8/16 → final / yarı / çeyrek / son 16) → **Fikstür / Tablo Kanalları** ve
  **Maç Kanalları** (her kupanın kendi kanalları: fikstür, grup tablosu/eleme ağacı, isteğe bağlı duyuru; sonuç onay, sonuçlar, saat
  ayarlama, günün maçları) → **Kura Çek** → **Kupayı Başlat**. Maçlar ligdeki gibi oynanır: her gün 02:00'de o günün kupa maçları
  fikstür kanalına (1 maç günü = 1 gün), saat ayarlama açılır, kaptanlar sonucu bildirir, yetkili onaylar; bildirilmeyen maç 0-0.
  Grup bitince **Eleme Kurasını Çek** (üst torba alt torbayla, aynı gruptan eşleşme yok), her tur bitince **Sonraki Turu Başlat**,
  final sonrası **Kupayı Bitir**. Eleme rövanşlı (1. maç bir gün, rövanş ertesi gün; toplam skor), final tek maç. Penaltı yok: Mamoball'da
  eşleşmeyi bitiren maç (rövanş / final) altın golle biter, toplamı eşitleyen skor bildirilemez ve onaylanamaz; yalnızca o maç
  bildirilmeyip ya da hükmenle eşitlik kalırsa yetkili **Turu Geçeni Seç**. Elemede erteleme yok. Tablo kanalında canlı grup tablosu ve eleme ağacı (tek mesaj,
  her onayda düzenlenir); şampiyon görseli duyuru kanalına. Kurulum ve tur geçişi ana yönetici, turu geçeni seçme yetkili.
- **Ligi başlat:** lig kartında **Ligi Başlat** → onay sorusu → çift devreli fikstür üretilir (Berger tablosu, ev/deplasman dengeli;
  tek sayıda takımda haftalık "bay"), tüm program fikstür kanalına, başlangıç puan durumu (0) puan durumu kanalına atılır.
  Mamoball'da **1 hafta = 1 gün**: 1. hafta, başlatmadan sonraki ilk **02:00 (TR)**; sonra her gün aynı saatte sıradaki hafta +
  güncel puan durumu. Puan 3/1/0; sıralama puan → ikili averaj → averaj → atılan gol → en az hükmen → isim. Bildirilmeyen maç 0-0 ve
  puansız. Başladıktan sonra takımlar değiştirilemez.
- **Günlük paylaşım:** bot her dakika sırası gelen ligleri kontrol eder; her gün 02:00 (TR) sıradaki haftanın fikstürünü (o günün
  tarihiyle) fikstür kanalına, güncel puan durumunu puan durumu kanalına atar. Bot o saatte kapalıysa açılınca hemen telafi eder
  (kaçan haftalar sırayla). Kanal yazılamıyorsa hafta atlanmaz, 1 saat sonra yeniden denenir. Son haftadan bir gün sonra son puan
  durumu ile döngü biter.
- **Saat ayarlama (kaptanlar):** hafta paylaşılınca **saat ayarlama kanalına** "N. Hafta Saat Ayarlama Başladı" + **Saat Ayarla**
  butonu düşer. Kaptan basınca bu hafta oynanacak maçları görür (önce varsa ertelenen maç, sonra haftanın maçı): **Saat Teklifi
  Gönder** (20:00–02:00, 15 dk aralık) → teklif kanala rakip kaptanlar etiketlenerek düşer; **Kabul Et** / yeni teklif / **Hükmen
  Ver** / **Ertele** (ertelenen maçta ve son haftada Ertele yok). Teklif gönderen takım, rakip yanıtlayana kadar o maçta işlem yapamaz (sıra rakipte). Takım başına 3 teklif; ikisi de biterse ilk tekliflerin ortası (15 dk'ya
  yuvarlanır). Kabul veya ortalama → **günün maçları kanalına** "A - B / Maç saati: 23:00". Süre: paylaşım gününün **20:00**'si (TR);
  ilk teklif 19:30'dan sonra geldiyse **20:30**. Sürede: tek taraf teklif verdiyse cevapsız taraf **hükmen** kaybeder (3-0, sonuç
  kanalına), iki taraf da verdiyse ortası, kimse vermediyse hiçbir şey (02:00'de sonuç bildirilmemişse 0-0; sonuç kanalında "Saat önerisi yapılmadı" notu). Hükmen Ver → veren takım
  3-0 kaybeder (sonuç kanalı); Ertele → günün maçlarına "ertelendi (X tarafından)", maç sıradaki haftaya kayar (o hafta iki maç; sonuç
  bildiriminde seçim çıkar), tekrar ertelenemez. Hükmen Ver / Ertele devre başına 3 hak; cevapsızlık hükmeni hak saymaz.
- **Hükmen birikimi & canlı tablo:** bir devrede 3 / sezonda 4 hükmen+bildirmeme → yetkili kanalına "Takımı Kapat / Yok Say" kartı;
  kapatılan takımın kaptanları sonraki sezon kaptan olamaz. Puan kanalında sabit "Canlı puan durumu" mesajı her sonuçta güncellenir.
- **Rakip teyidi, kopma, itiraz:** rakip kaptan bekleyen sonuçta **Skoru Onayla / Skor Yanlış** der (yanlışsa kendi skorunu girer,
  yetkili karar verir). Skor formunda kopma durumu seçilir; tamamlanamayan maçta yetkili **Tekrar Oynatılsın** diyebilir (maç sıradaki
  haftaya, hak düşmez). Onaylı sonuca haftası kapanana kadar kaptan kanıtla **İtiraz Et** açar → onay kanalında itiraz konusu →
  yetkili kabul (onayı geri alır) / red. Açık itirazlı maç puan tablosu mesajında dipnotla görünür.
- **Onayı geri al / geç onay:** yetkili onaylı sonuç kartındaki **Onayı Geri Al** ile bildirimi yeniden bekletir (maç puan tablosundan
  düşer), skoru düzeltip yeniden onaylar; sonuç kanalındaki mesaj düzenlenir. Haftası kapanmış bir sonuç sonradan onaylanırsa o
  haftanın krallık görselleri yeniden atılır.
- **Maç konuları, erteleme, rakip gelmedi:** her maç için saat kanalında konu (thread) açılır; teklifler orada. Ertele
  → rakibe sorulur (kabul: hemen ertelenir; red ya da 1 saat cevapsızlık: yine ertelenir). **Erteleme hakkı her durumda talebi açan
  takımdan düşer.** Kesin saatten 10 dk sonra gelmeyen rakibe karşı oda ekran görüntüsüyle
  "Rakip Gelmedi" → yetkili onaylarsa 3-0 hükmen. Yetkili konudan hükmeni/ertelemeyi geri alabilir; lig kartında Telafi Günü ve
  "şimdi işlet/at/hesapla" araçları. Taraflar anlaşamazsa yetkili konudaki **Saat Ata (yetkili)** ile saati doğrudan belirler
  (kaptan teklifleri yerine geçer; günün maçlarına "saat yetkili tarafından belirlendi" notuyla düşer).
- **Transfer sistemi:** lig kartında **Transfer Dönemini Başlat** (ligin transfer kanalı ayarlı olmalı: lig kartı → Kanallar →
  Transfer kanalları). Transfer kanalına butonlu mesaj düşer: kaptanlar **Oyuncu Transfer Et** (kayıtlı ve takımsız oyuncu seçilir;
  talep kanala "X, A takımına transfer edildi" kartı olarak düşer; kaptan **Transferi İptal Et**, yetkili **Onayla / Reddet**; onayda
  oyuncu kadroya girer ve takım rolü verilir) ve **Oyuncu Feshle** (kadrosundaki oyuncu çıkarılır, takım rolü alınır, fesih kanalına
  düşer); oyuncular **Kendini Feshle** (onay adımıyla takımdan ayrılır). Takımı olan oyuncu transfer edilemez; kaptanlar feshedilemez;
  kadro en fazla 7 (bekleyen transferler dahil). **Transfer Dönemini Kapat**: bekleyen transfer varsa kapanmaz. Yetkili panelinde
  **Zorunlu Transfer / Zorunlu Fesih** (kadro düzenleme yetkisi): sezon içinde de kullanılır; oyuncu takımı varsa önce oradan
  feshedilir, hedef takıma girer; mesajlar ilgili ligin transfer/fesih kanalına yansır.
- **ELO (Rush):** yetkili paneli → **Kanal Ayarla → ELO kanalları** (Rush kuyruk, ELO maç, ELO sonuç, ELO liderlik), sonra **ELO
  Panellerini Kur**. Kuyruk mesajından Kaleci / Hücum olarak gir; 8 kişi ve tam 2 kaleci olunca bot puana göre dengeli iki takım
  kurar ve ELO maç kanalında konu açılır (oda TYL RUSH / şifre TYL, 10 dk lobi, 7 dk tek yarı, altın gol). Maç bitince **Sonuç
  Bildir** (skor + ekran görüntüsü); rakip takımdan 2 onay ya da 10 dk itirazsız → kesinleşir, puanlar işlenir, ELO sonuç kanalına
  ve ELO liderlik tablosuna düşer; itirazda yetkili Kesinleştir / İptal. Herkes 1000 puan, K=32 (ilk 10 maç 48); **günlük maç
  sınırı yok**; 60 dk hareketsiz kuyruktan düşer. Yetkili: **ELO Ceza** (Rush puanı / kuyruk yasağı), **ELO Sezonunu Sıfırla**.
- **Ranked (ELO'dan AYRI sistem):** **Kanal Ayarla → Ranked kanalları** (lobi, Ranked maç, Ranked sonuç, Ranked liderlik), sonra
  **Ranked Panellerini Kur**. **1v1 / 2v2 / 3v3** rekabetçi eşleşme, **4v4** ise **Hazırlık Maçı** adıyla yapılır ama sonucu yine
  Ranked puanına işler. Lobi kur (arkadaşlarını seç), herkes kabul edince **Eşleşme Ara**; aynı modda en yakın puanlı lobiyle
  eşleşir (aralık bekledikçe genişler); her modun kendi puanı ve seviyesi var, Rush puanına karışmaz. Eşleşme bulununca **10 dk**
  içinde odaya gelinmelidir; gelmeyene yetkili **puan cezası** ve/veya **süreli eşleşme arama yasağı** (1 saat – 7 gün) verir
  (**Ranked Ceza**). Ortak kural: oyuncu aynı anda tek kuyruk / lobi / açık maçta olabilir.
- **Krallık (istatistik):** her gün fikstürle birlikte ligin **krallık kanalına** (lig kartı → Kanallar; isteğe bağlı ayrı
  "haftanın oyuncusu" ve "haftanın takımı" kanalları ayarlanırsa maçın adamı / haftanın takımı oraya düşer) biten haftanın onaylı
  sonuçlarından üç görsel grubu: Gol / Asist / CS Kralı (sezon toplamı, ilk 3), **Maçın Adamı** (haftanın en çok gol+asist+CS yapanı,
  profil resmiyle), **Haftanın Takımı** (mevki başına 2: ilk 4 sahada, 4 yedek; kaleci CS'ye, diğerleri gol+asist'e göre). Kullanıcının
  şablonları üzerine çizilir; ilk hafta / veri yokken atılmaz.

## Dosyalar

- `src/index.ts` — giriş noktası, başlangıç ve kapanış sırası
- `src/config.ts` — `.env` okuma ve doğrulama
- `src/db/` — SQLite (Node yerleşik `node:sqlite`) ve migration'lar
- `src/discord/` — istemci, dispatcher, komutlar, buton/form işleyicileri
- `data/` — veritabanı, yüklenen resimler ve loglar (git'e girmez)

## Kontrol

```bash
npm run check
```

Tip denetimi yapar; kodu çalıştırmaz.
