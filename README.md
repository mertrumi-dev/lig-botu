# LİG BOTU

Mamoball TPL ligi için Discord yönetim botu.

## Gereksinimler

- Node.js 24 (LTS) — `node --version`
- Bağımlılıklar: `npm install`

## Kurulum

1. `.env.example` dosyasını `.env` adıyla kopyala ve değerleri doldur (token, uygulama ID, sunucu ID).
2. Komutları Discord sunucusuna kaydet (komut listesi değiştiğinde tekrar çalıştırılır):

   ```bash
   npm run deploy
   ```

3. Botu başlat:

   ```bash
   npm start
   ```

   Durdurmak için terminalde `Ctrl+C`.

## Komutlar

- `/durum` — botun ayakta olduğunu, gecikmeyi ve veritabanı sağlığını gösterir (yalnızca "Sunucuyu Yönet" yetkisi olanlara görünür).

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
