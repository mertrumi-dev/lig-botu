---
product: TYL BOT (lig-botu)
repo: mertrumi-dev/lig-botu
type: discord botu
language: TypeScript (Node.js 24+, type-stripping ile `node src/index.ts`) + discord.js 14, @napi-rs/canvas, node:sqlite
runs_on: VPS (Windows Server) — kaynak: deploy/README.md, deploy/*.ps1
run_method: Windows Zamanlanmış Görev (Scheduled Task) "TPL Bot" → deploy/run-bot.cmd döngüsü (SYSTEM)
status: canlı (kaynak: CLAUDE.md "2026-09-26'da TYL sunucusunda çalışmaya başladı"; bu dosya yazılırken çalışma durumu ölçülmedi)
---

## 1. Ürün ne yapıyor
Mamoball oyununun Discord üzerinden yürütülen TYL ligini yöneten Discord botu. Takım başvurusu, fikstür ve günlük hafta
paylaşımı (her gün 02:00 TR), saat ayarlama, maç sonucu bildirme/onay, puan tablosu, transfer, kupa, 1v1 turnuva, hazırlık
maçı eşleştirme ve profil/görsel kartlarını üretir. Kullananlar: TYL Discord sunucusundaki oyuncular, takım kaptanları ve
yetkililer; tüm etkileşim Discord slash komutları, butonlar ve formlar üzerinden.

## 2. Nerede ve nasıl çalışıyor
- Sunucu: Windows Server (adres burada yazılmaz). Klasör düzeni (`deploy/README.md`):
  - `C:\tpl-bot\app` — git klonu, `.env` burada
  - `C:\tpl-bot\data` — veritabanı, resimler, bot logu (`.env` içinde `DATA_DIR`)
  - `C:\tpl-bot\logs` — `runner.log`, `deploy.log`, `backup.log`
  - `C:\tpl-bot\backups\<yyyy-MM-dd_HHmm>` — günlük yedek, 14 gün tutulur
- Başlatma: `node src\index.ts` (`npm start`). Sunucuda Zamanlanmış Görev **"TPL Bot"** Windows açılışında
  `deploy\run-bot.cmd`'yi SYSTEM olarak çalıştırır; bot kapanırsa 10 sn sonra yeniden açar, çıkış kodu 78 (token/ayar hatası)
  ise 5 dk bekler.
- Diğer görevler (`deploy/install-tasks.ps1`):
  - **"TPL Bot Deploy"** — her dakika `deploy\deploy.ps1`: `origin/main`'de yeni commit varsa `git reset --hard`, gerekirse
    `npm ci` ve komut kaydı, sonra `node` sürecini öldürür (döngü yeni kodla açar).
  - **"TPL Bot Backup"** — her gün 04:00 (sunucu saati) `deploy\backup.ps1`.
- Log dosyaları:
  - `C:\tpl-bot\data\logs\bot.log` — uygulama logu (`src/logger.ts`; satır formatı `ISO-zaman SEVİYE mesaj {json-meta}`,
    seviyeler DEBUG/INFO/WARN/ERROR; dönüşüm/rotasyon yok, sürekli eklenir)
  - `C:\tpl-bot\logs\runner.log` — botun stdout/stderr'i + "bot basliyor / bot kapandi, cikis kodu N" satırları (20 MB'da `.1`'e döner)
  - `C:\tpl-bot\logs\deploy.log` — "Yeni surum: abc1234 -> def5678", "deploy tamam", "git fetch basarisiz (kod N)"
  - `C:\tpl-bot\logs\backup.log` — yedek sonucu
- Yeniden başlatma: `Get-Process node | Stop-Process -Force` (10 sn içinde döngü açar) ya da `main`'e push/merge (≤ 1 dk'da deploy).
  Durdur: `Stop-ScheduledTask "TPL Bot"` + node sürecini öldür. Başlat: `Start-ScheduledTask "TPL Bot"`.

## 3. Sakladığı veriler
- SQLite (`node:sqlite`), tek dosya: `<DATA_DIR>/lig.sqlite` → sunucuda `C:\tpl-bot\data\lig.sqlite`, WAL modu.
- Resimler: `<DATA_DIR>/uploads/`. Migration öncesi yedekler: `<DATA_DIR>/lig.before-<id>-<zaman>.sqlite`.
- Şema sürümü: `schema_migrations` tablosu (`MAX(id)`), migration'lar `src/db/migrations.ts`.
- Önemli tablolar (zaman alanları ISO-8601 UTC metin, çoğunda `created_at`):
  - `players` — oyuncular (`status`: pending/approved/rejected)
  - `seasons`, `team_applications` (takımlar, `status`), `team_members`
  - `leagues` (`status`: waiting/active/finished, `next_post_at`, `last_posted_round`), `league_teams`
  - `matches` (`status`: scheduled/played/postponed/forfeit, skorlar, `round`), `match_reports` (`status`: pending/approved),
    `match_stats`, `match_scheduling` (saat ayarlama durumu), `disputes` (itirazlar), `noshow_claims`
  - `transfers`, `releases`
  - `cups`, `cup_teams`, `cup_match_info`
  - `tournaments`, `tournament_entries`, `tournament_rounds`, `tournament_matches` (1v1 turnuva)
  - `scrim_searches`, `scrim_matches` (hazırlık maçı)
  - `elo_*` tabloları (ELO/Ranked; bu sezon kapalı, `src/elo/season.ts` `ELO_RANKED_ACTIVE = false`)
  - `guild_settings`, `staff_permissions`, `maintenance_tasks`, `demo_*`

## 4. Dashboard'da gösterilebilecek canlı bilgiler
| Bilgi | Şu an nereden okunur | Değişme sıklığı |
|---|---|---|
| Bot süreci çalışıyor mu | Sunucuda `node` süreci / "TPL Bot" görevi durumu; `runner.log` son "bot basliyor/kapandi" satırı | anlık |
| Discord'a bağlı mı, gecikme (ws ping), uptime, DB sağlığı, şema sürümü | Yalnızca Discord'da `/durum` komutu (`src/discord/commands/durum.ts`); dışarıya verilmiyor | anlık |
| Son aktivite zamanı | `bot.log` son satırının zamanı | her etkileşim/dakikalık döngü |
| Son 24 saat hata/uyarı sayısı | `bot.log` içinde son 24 saatin `ERROR` / `WARN` satırları | sürekli |
| Son deploy (commit + zaman), deploy hataları | `deploy.log` | push başına |
| Son yedek başarılı mı | `backup.log` / `C:\tpl-bot\backups` son klasör | günde 1 |
| Aktif lig(ler), hafta, sıradaki paylaşım | `leagues` (`status='active'`, `last_posted_round`, `next_post_at`) | günde 1 (02:00 TR) |
| Onay bekleyen maç sonucu sayısı | `match_reports` `status='pending'` | gün içinde |
| Oynanan / kalan maç sayısı | `matches` `status` dağılımı | gün içinde |
| Açık itiraz sayısı | `disputes` `status='open'` | nadir |
| Kayıtlı oyuncu / onaylı takım sayısı | `players` `status='approved'`, `team_applications` `status='approved'` | gün içinde |
| Bekleyen transfer | `transfers` `status='pending'` | transfer döneminde |
| 1v1 turnuva durumu | `tournaments.status`, `tournament_matches` | turnuva süresince |
| Hazırlık maçı arama/eşleşme | `scrim_searches` (`status='searching'`), `scrim_matches` (`status='open'`) | dakikalar |

## 5. Şu an dışarıya veri veriyor mu?
Yok. Kodda HTTP sunucusu, health check endpoint'i, webhook ya da heartbeat dosyası yok (`createServer` / `listen` / express
bulunmadı). Sağlık bilgisi yalnızca Discord içindeki `/durum` komutuyla ve sunucudaki log dosyalarıyla görülebiliyor.

## 6. Dashboard'a bağlamak için önerin
**Öneri: botun içine küçük bir "nabız" (heartbeat) gönderici.** Mevcut dakikalık zamanlayıcı (`src/lig/scheduler.ts`, 60 sn)
gibi ayrı bir `setInterval` her 30-60 sn'de merkezi dashboard adresine HTTPS POST atar. Gövde örneği: zaman, uptime,
Discord ws ping, `pingDatabase` sonucu, şema sürümü, son 24 saat hata sayısı (logger'da bellekte sayaç), ve birkaç DB sayısı
(aktif lig/hafta, bekleyen sonuç, açık itiraz, kayıtlı oyuncu). Adres ve anahtar `.env`'den iki yeni değişkenle
(ör. `DASHBOARD_URL`, `DASHBOARD_TOKEN`); boşsa özellik kapalı.
- Neden bu: sunucu dışarıdan erişilemiyor (giriş SSH ile), port açmak ve güvenlik duvarı ayarı gerektirmez; giden HTTPS zaten
  Discord için çalışıyor. Nabız gelmezse dashboard "bot düştü" der (process ölüyse kendini bildiremeyeceği için bu şart).
- Gereken değişiklik: 1 yeni dosya (~50 satır) + `src/index.ts`'te başlat/durdur + logger'a hata sayacı + `.env.example`'a 2 isim.
- Risk: düşük. POST hatası botu etkilememeli (try/catch, kısa timeout, yalnızca log). Her merge botu yeniden başlatır → nabızda
  kısa boşluk normal. Sunucuda DNS sorunu yaşandığı biliniyor (bkz. 8) — o durumda nabız da gitmez, bu da doğru bir alarm olur.
- Alternatif (deploy/zamanlama tarafı da görünsün istenirse): `deploy.ps1` sonunda son deploy bilgisini aynı adrese POST etmek.

## 7. Bağımlılıklar ve erişim
- Dış servisler: **Discord** (gateway + REST; tek dış bağımlılık), **GitHub** (sunucu `main`'i salt-okunur deploy anahtarıyla çeker).
- Sunucuda Discord erişimi için **GoodbyeDPI** Windows servisi gerekiyor (Türkiye).
- VPN/Tailscale: kodda/configte yok. Sunucuya erişim SSH anahtarıyla (anahtar ve adres burada yazılmaz).
- Env değişkenleri (`src/config.ts`, `.env.example`): `DISCORD_TOKEN`, `DISCORD_CLIENT_ID`, `DISCORD_GUILD_ID` (zorunlu),
  `DATA_DIR`, `LOG_LEVEL` (isteğe bağlı).

## 8. Bilinen sorunlar
- Sunucuda DNS kesintisi yaşandı (GoodbyeDPI DNS yönlendirmesi, 2026-09-26; çözümü `deploy/README.md`). Belirti: bot online
  görünür ama cevap veremez, `deploy.log`'da `git fetch basarisiz (kod 128)`.
- `bot.log` hiç döndürülmüyor (rotasyon yok), zamanla büyür.
- Beklenen hatalarda log'a tam stack yazılıyor (CLAUDE.md "bilinen küçük borç") → hata sayısı metriği şişebilir.
- Windows Server "Evaluation" lisansı süreli; dolarsa sunucu saatte bir kapanır (kalan süre BİLİNMİYOR).
- Merge = deploy = bot yeniden başlar; bellekte süren işler (ör. toplu DM gönderimi) yarıda kesilir.
- Sunucuya buluttan erişim yok; loglar yalnızca SSH anahtarının olduğu makineden okunabiliyor.
