# Yeni bot hesabi / yeni sunucu: DISCORD_TOKEN, DISCORD_CLIENT_ID, DISCORD_GUILD_ID degisir (ornek: test sunucusundan gercek TPL'ye gecis).
# Sunucuda elle calistirilir (SSH ya da RDP, yonetici PowerShell):
#   powershell -ExecutionPolicy Bypass -File C:\tpl-bot\app\deploy\switch-bot.ps1
# Ne yapar: degerleri sorar (token gizli yazilir; hicbir deger ekrana/loga yazilmaz), botu durdurur, istenirse eski veriyi
# (veritabani + resimler) yedekleyip SIFIRLAR (yeni sunucu = temiz baslangic), .env'i yazar (DATA_DIR/LOG_LEVEL korunur),
# davet linkini gosterir, komutlari yeni sunucuya kaydeder ve botu baslatir.
$ErrorActionPreference = "Stop"
$root = "C:\tpl-bot"
$app = "$root\app"
$envFile = "$app\.env"
$env:Path = "C:\Program Files\nodejs;C:\Program Files\Git\cmd;" + $env:Path

# Botun ihtiyac duydugu izinler (davet linki): Kanali Gor, Mesaj Gonder, Baglanti Yerlestir, Dosya Ekle, Mesaj Gecmisi,
# Mesajlari Yonet (sabitleme), Rolleri Yonet, Takma Adlari Yonet, Ifadeleri Yonet (takim emojileri), Konu Olustur,
# Konularda Mesaj, Konulari Yonet (arsivleme). Toplam bit degeri:
$permissions = "327894035456"

function Read-Snowflake($label) {
  while ($true) {
    $v = (Read-Host $label).Trim()
    if ($v -match '^\d{17,20}$') { return $v }
    Write-Host "  17-20 haneli bir sayi olmali; tekrar dene."
  }
}

Write-Host ""
Write-Host "=== TPL Bot: yeni bot hesabi / yeni sunucu ==="
Write-Host "1/3  Developer Portal > Bot > Reset Token ile aldigin token'i yapistir (yazdigin gorunmez):"
$secure = Read-Host "DISCORD_TOKEN" -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
$token = [Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr).Trim()
[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
if ($token.Length -lt 50 -or $token -match '\s') { throw "Token bos, cok kisa ya da bosluk iceriyor; Developer Portal'dan tekrar kopyala." }
Write-Host "2/3  Developer Portal > General Information > Application ID:"
$clientId = Read-Snowflake "DISCORD_CLIENT_ID"
Write-Host "3/3  Discord'da Gelistirici Modu acikken sunucuya sag tik > Sunucu ID'sini Kopyala:"
$guildId = Read-Snowflake "DISCORD_GUILD_ID"
$wipe = (Read-Host "Eski veri (veritabani + resimler) yedeklenip SIFIRLANSIN mi? Yeni sunucu icin 'evet' onerilir (evet/hayir)").Trim().ToLower()

Write-Host ""
Write-Host "Bot durduruluyor..."
Stop-ScheduledTask -TaskName "TPL Bot" -ErrorAction SilentlyContinue
Get-Process node -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 3

if ($wipe -in @("e", "evet", "y", "yes")) {
  $stamp = Get-Date -Format "yyyyMMdd-HHmmss"
  $dest = "$root\backups\eski-veri-$stamp"
  New-Item -ItemType Directory -Force -Path $dest | Out-Null
  foreach ($name in @("lig.sqlite", "lig.sqlite-wal", "lig.sqlite-shm", "uploads")) {
    $p = "$root\data\$name"
    if (Test-Path $p) { Move-Item -Path $p -Destination $dest -Force }
  }
  Write-Host "Eski veri tasindi: $dest (bot acilinca bos veritabani olusur)"
}

# .env: yalnizca uc Discord degeri degisir; diger satirlar (DATA_DIR, LOG_LEVEL) korunur.
$keep = @()
if (Test-Path $envFile) { $keep = @(Get-Content $envFile | Where-Object { $_ -notmatch '^\s*DISCORD_(TOKEN|CLIENT_ID|GUILD_ID)\s*=' }) }
if (-not ($keep -match '^\s*DATA_DIR\s*=')) { $keep += "DATA_DIR=$root\data" }
$lines = @("DISCORD_TOKEN=$token", "DISCORD_CLIENT_ID=$clientId", "DISCORD_GUILD_ID=$guildId") + $keep
[IO.File]::WriteAllLines($envFile, [string[]]$lines)
$token = $null
Write-Host ".env yazildi: $envFile"

Write-Host ""
Write-Host "Botu yeni sunucuya davet et (tarayicida ac, sunucuyu sec, Yetkilendir):"
Write-Host "  https://discord.com/oauth2/authorize?client_id=$clientId&scope=bot%20applications.commands&permissions=$permissions"
Write-Host "Davetten sonra sunucu ayarlarinda bot rolunu, yonetecegi rollerin (yetkili/kayitli/kaptan/takim) USTUNE tasi."
$null = Read-Host "Bot sunucuya eklendiyse Enter'a bas"

Set-Location $app
Write-Host "Komutlar yeni sunucuya kaydediliyor..."
& node src\deploy-commands.ts
if ($LASTEXITCODE -ne 0) {
  Write-Host "Komut kaydi basarisiz. Bot sunucuda degilse once davet et, sonra sunucuda su komutu calistir:"
  Write-Host "  cd C:\tpl-bot\app; node src\deploy-commands.ts"
}

Start-ScheduledTask -TaskName "TPL Bot"
Write-Host ""
Write-Host "Bot baslatildi. 20 sn sonra kontrol: Get-Content C:\tpl-bot\data\logs\bot.log -Tail 10"
Write-Host "Discord'da: /durum → 'Discord baglantisi hazir' ve kurulum kontrolu; sonra /ayar yetkili-rol / kayitli-rol / kaptan-rol,"
Write-Host "yetkili paneli (/panel yetkili) → Kanal Ayarla (Genel / ELO / Ranked), lig kartlarinda Kanallar."
