# LİG BOTU

Mamoball TPL ligi için Discord yönetim botu.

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
  Kanallar (yetkili, log, ID) yetkili panelindeki **Kanal Ayarla** formundan seçilir.
- `/panel kayit` — bulunulan kanala "Lige Kayıt Ol" butonu.
- `/panel takim` — bulunulan kanala "Takım Başvurusu Yap" / "Başvurumu Düzenle" butonları.
- `/panel mac` — bulunulan kanala "Maç Sonucu Bildir" butonu (haftalık fikstür mesajında da bulunur).
- `/panel yetkili` — bulunulan kanala yetkili paneli (Oyuncu İsim/ID Güncelle, Takım Kadrosu Düzenle, Lig Ayarla, Yetki Yönet,
  Yetkili Listesi, Kanal Ayarla).
- `/ayar ana-yonetici ekle|cikar kullanici:@...` — bot yetkisi dağıtabilen kişiler; yalnızca sunucu sahibi kullanır.
- `/basvuru ac sezon:<n>` — sezonu (yoksa) oluşturur ve takım başvurularını açar.
- `/basvuru kapat` — başvuruları kapatır; bekleyenlerin tümü yetkili kanalına Onayla/Reddet ile düşer.
- `/basvuru durum` — açık/kapalı durumu ve takım listesi.

## Akışlar

- **Oyuncu kaydı:** buton → form (isim, `#ID`, profil resmi) → yetkili kanalı → Onayla (kayıtlı rolü + takma ad = oyun içi isim +
  ID kanalına profil resmi/isim/ID kartı) / Reddet (sebep DM).
- **Takım başvurusu:** başvurular açıkken C1/C2 kaptan tek formla (ad, logo, C1, C2, 2-5 oyuncu) başvurur ve düzenleyebilir;
  herkes kayıtlı olmalı, bir oyuncu bir takımda. Logo PNG/JPG ve en fazla 256 KB (Discord rol ikonu sınırı).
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
- **Takım kadrosu düzenleme (yetkili):** panelden mevcut sezonun takımı seçilir (bekleyen veya onaylı), C1/C2/oyuncular
  mevcut kadroyla dolu gelen formda değiştirilir. Kadro kuralları aynen ("gönderen kaptan olmalı" hariç). Onaylı takımda
  takım rolü çıkanlardan alınır, girenlere verilir; kaptan rolü kaptanlığa göre eklenir/alınır. Ad ve logo buradan değişmez.
  Seçim listesi en fazla 25 takım gösterir.
- **Lig (ana yönetici):** panelden **Lig Ayarla** → lig listesi; **Lig Oluştur** formu: ad, takım sayısı, takımlar (sezonun onaylı ve
  boşta takımları; her seçeneğin altında kadrosu), fikstür kanalı, puan durumu kanalı. Lig "bekliyor" olarak kaydolur; listeden seçilip
  kartında takımlar/kadrolar görülür, **Düzenle** ile takımlar ve kanallar değiştirilir (yalnızca bekleyen ligde). Bir takım sezonda tek
  ligde; lig adı sezonda tekil. Her takımın devre başına 3 hükmen, 3 erteleme hakkı vardır (kullanımı sonuç girişiyle gelecek).
- **Ligi başlat:** lig kartında **Ligi Başlat** → onay sorusu → çift devreli fikstür üretilir (Berger tablosu, ev/deplasman dengeli;
  tek sayıda takımda haftalık "bay"), tüm program fikstür kanalına, başlangıç puan durumu (0) puan durumu kanalına atılır.
  Mamoball'da **1 hafta = 1 gün**: 1. hafta, başlatmadan sonraki ilk **02:00 (TR)**; sonra her gün aynı saatte sıradaki hafta +
  güncel puan durumu. Puan 3/1/0; sıralama puan → averaj → atılan gol → isim. Başladıktan sonra takımlar değiştirilemez.
- **Günlük paylaşım:** bot her dakika sırası gelen ligleri kontrol eder; her gün 02:00 (TR) sıradaki haftanın fikstürünü (o günün
  tarihiyle) fikstür kanalına, güncel puan durumunu puan durumu kanalına atar. Bot o saatte kapalıysa açılınca hemen telafi eder
  (kaçan haftalar sırayla). Kanal yazılamıyorsa hafta atlanmaz, 1 saat sonra yeniden denenir. Son haftadan bir gün sonra son puan
  durumu ile döngü biter.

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
