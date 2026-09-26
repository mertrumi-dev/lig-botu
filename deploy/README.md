# Sunucu kurulumu (Windows Server)

Bot sunucuda 7/24 çalışır; Mac/Windows sadece GitHub'a push eder. Sunucu her dakika `main` dalına bakar,
yeni commit varsa kendini günceller ve botu yeniden başlatır.

## Sunucu düzeni

```
C:\tpl-bot\
  app\        git klonu (bu depo); .env burada (git dışı)
  data\       veritabanı, resimler, bot logu  (.env içinde DATA_DIR=C:\tpl-bot\data)
  .ssh\       deploy_key (GitHub'a salt-okunur), known_hosts
  logs\       runner.log (bot stdout), deploy.log, backup.log
  backups\    günlük yedekler (14 gün)
C:\Tools\goodbyedpi-...\   GoodbyeDPI, Windows servisi "GoodbyeDPI" (Türkiye'den Discord erişimi için)
```

## Zamanlanmış görevler (`deploy\install-tasks.ps1` kurar)

| Görev | Ne zaman | Ne yapar |
|---|---|---|
| TPL Bot | Windows açılışında | `run-bot.cmd`: botu çalıştırır, kapanırsa 10 sn sonra yeniden açar |
| TPL Bot Deploy | her dakika | `deploy.ps1`: GitHub'da yeni commit varsa çek, gerekirse `npm ci` / komut kaydı, botu yeniden başlat |
| TPL Bot Backup | her gün 04:00 (sunucu saati) | `backup.ps1`: veritabanı + resimler → `backups\<tarih>` |

## Sık işler (SSH veya RDP, yönetici PowerShell)

- Bot logu: `Get-Content C:\tpl-bot\data\logs\bot.log -Tail 50`
- Deploy logu: `Get-Content C:\tpl-bot\logs\deploy.log -Tail 20`
- Botu elle yeniden başlat: `Get-Process node | Stop-Process -Force` (döngü 10 sn içinde açar)
- Botu durdur: `Stop-ScheduledTask "TPL Bot"; Get-Process node | Stop-Process -Force`
- Botu başlat: `Start-ScheduledTask "TPL Bot"`
- Yedeği hemen al: `Start-ScheduledTask "TPL Bot Backup"`
- **Bot hesabı / sunucu değiştir** (yeni token + sunucu; ör. test sunucusundan gerçek TPL'ye):
  `powershell -ExecutionPolicy Bypass -File C:	pl-botappdeployswitch-bot.ps1` — token'ı gizli sorar ve **Discord'a
  doğrulatır** (kabul edilmezse hiçbir şey değişmez), uygulama ID'sini token'dan bulur, sunucu ID'sini sorar, bot o sunucuda
  değilse davet linkini verip bekler, eski veriyi `backupseski-veri-<tarih>` altına taşıyıp sıfırlar (istenirse), `.env`'i
  yazar, komutları kaydeder ve botu başlatıp bağlantıyı doğrular. Yarıda kesilse bile botu geri başlatır.
  Sonra Discord'da: bot rolünü yönettiği rollerin üstüne taşı, `/durum`, `/ayar yetkili-rol | kayitli-rol | kaptan-rol`,
  `/panel yetkili` → Kanal Ayarla, lig kartı → Kanallar.
- Token/ayar hatasında bot 10 sn'de bir değil **5 dakikada bir** dener (çıkış kodu 78); `.env` düzeltilince kendi kendine bağlanır.

## DNS çalışmıyorsa (git fetch / Discord hataları)

Belirti: `deploy.log`'da sürekli `git fetch basarisiz (kod 128)`, Discord istekleri "remote name could not be resolved" ya da
`internal network error`. Sebep: **GoodbyeDPI tüm DNS isteklerini kendi üst sunucusuna yönlendirir**; o sunucu cevap vermezse
sunucuda DNS tamamen ölür (2026-09-26'da `77.88.8.8:1253` böyle öldü).

Teşhis (servis kapalıyken DNS çalışıyorsa sebep budur):
```
Stop-Service GoodbyeDPI; nslookup discord.com 8.8.8.8; Start-Service GoodbyeDPI
```
Çözüm — DNS yönlendirmesini kaldır (Windows'un kendi DNS'i 8.8.8.8 kullanılır, DPI atlatma kalır):
```
Set-ItemProperty -Path 'HKLM:SYSTEMCurrentControlSetServicesGoodbyeDPI' -Name ImagePath -Value 'C:Toolsgoodbyedpi-0.2.3rc3-turkey_64goodbyedpi.exe -5 --set-ttl 5'
Restart-Service GoodbyeDPI; ipconfig /flushdns; nslookup discord.com
```
DNS yine hijack edilirse `C:Toolsgoodbyedpi-0.2.3rc3-turkey` altındaki `*_alternative*` hazır ayarlarındaki başka bir
`--dns-addr` değeriyle denenir.

## Kurallar

- Sunucu çalışırken Mac/Windows'ta botu **başlatma** (aynı token, iki bağlantı birbirini düşürür).
- `data\` yalnızca sunucuda; yerelde test için `seed:test` kullan.
- Komut listesi değişince ayrıca bir şey yapmaya gerek yok; deploy scripti fark edip kaydeder.
