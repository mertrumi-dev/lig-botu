# Yeni bot hesabi / yeni sunucu gecisi: DISCORD_TOKEN, DISCORD_CLIENT_ID, DISCORD_GUILD_ID degisir.
# Sunucuda elle calistirilir (SSH ya da RDP, yonetici PowerShell):
#   powershell -ExecutionPolicy Bypass -File C:\tpl-bot\app\deploy\switch-bot.ps1
#
# Akis: token sorulur (gizli) -> Discord'a DOGRULATILIR (gecersizse hicbir sey degismez) -> uygulama ID'si token'dan bulunur ->
# sunucu ID'si sorulur -> bot o sunucuda mi diye bakilir, degilse davet linki verilir ve beklenir -> bot durur, eski veri
# istenirse yedeklenip sifirlanir -> .env yazilir -> komutlar sunucuya kaydedilir -> bot baslatilir ve baglanti dogrulanir.
# Hicbir asamada token ekrana ya da loga yazilmaz. Script yarida kesilse bile (finally) bot gorevi yeniden baslatilir.
$ErrorActionPreference = "Stop"
$root = "C:\tpl-bot"
$app = "$root\app"
$envFile = "$app\.env"
$env:Path = "C:\Program Files\nodejs;C:\Program Files\Git\cmd;" + $env:Path
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

# Botun ihtiyac duydugu izinler (davet linki): Kanali Gor, Mesaj Gonder, Baglanti Yerlestir, Dosya Ekle, Mesaj Gecmisi,
# Mesajlari Yonet (sabitleme), Rolleri Yonet, Takma Adlari Yonet, Ifadeleri Yonet (takim emojileri), Konu Olustur,
# Konularda Mesaj, Konulari Yonet (arsivleme).
$permissions = "327894035456"
$api = "https://discord.com/api/v10"

function Read-Snowflake($label) {
  while ($true) {
    $v = (Read-Host $label).Trim()
    if ($v -match '^\d{17,20}$') { return $v }
    Write-Host "  17-20 haneli bir sayi olmali; tekrar dene."
  }
}

# Discord bu sunucudan ara sira gecici hata dondurur (ornek: 40333 "internal network error", GoodbyeDPI uzerinden).
# Bu yuzden her istek birkac kez denenir.
# Tek deneme (istege bagli bilgiler icin; basarisiz olursa akis devam eder).
function Invoke-DiscordOnce($token, $path) {
  return Invoke-RestMethod -Uri ($api + $path) -Headers @{ Authorization = "Bot $token" } -Method Get -TimeoutSec 20
}

function Invoke-Discord($token, $path) {
  $lastErr = $null
  for ($i = 1; $i -le 4; $i++) {
    try {
      return Invoke-RestMethod -Uri ($api + $path) -Headers @{ Authorization = "Bot $token" } -Method Get -TimeoutSec 30
    } catch {
      $lastErr = $_
      if ($i -lt 4) {
        Write-Host ("  Discord'a ulasilamadi, {0}. deneme..." -f ($i + 1))
        Start-Sleep -Seconds ($i * 3)
      }
    }
  }
  throw $lastErr
}

$botStopped = $false
try {
  Write-Host ""
  Write-Host "=== TPL Bot: yeni bot hesabi / yeni sunucu ==="
  Write-Host "Developer Portal > Bot > Reset Token ile ALDIGIN YENI token'i yapistir (yazdigin gorunmez)."
  Write-Host "Not: token'i yapistirdiktan sonra portalda tekrar Reset Token yaparsan bu token gecersiz olur."

  $token = $null
  $me = $null
  while ($true) {
    $secure = Read-Host "DISCORD_TOKEN" -AsSecureString
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    $token = [Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr).Trim()
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
    if ([string]::IsNullOrWhiteSpace($token)) { Write-Host "  Bos token; tekrar dene."; continue }
    try {
      $me = Invoke-Discord $token "/users/@me"
      Write-Host ("  Token gecerli. Bot: {0} (id {1})" -f $me.username, $me.id)
      break
    } catch {
      Write-Host "  Discord token'i KABUL ETMEDI (401 / baglanti hatasi). Portalda Reset Token yapip yeni degeri yapistir."
      Write-Host ("  Ayrinti: {0}" -f $_.Exception.Message)
    }
  }

  # Uygulama (client) ID'si token'dan bulunur; elle girmeye gerek yok.
  # Bot hesaplarinda uygulama ID'si = bot kullanici ID'si; bu yuzden ek istek basarisiz olursa ona duseriz.
  $clientId = $me.id
  try {
    $appInfo = Invoke-DiscordOnce $token "/oauth2/applications/@me"
    if ($appInfo.id) { $clientId = $appInfo.id }
  } catch {
    # Bu sunucudan Discord bu uc noktayi vermeyebiliyor; sorun degil, bot ID'si zaten uygulama ID'sidir.
  }
  Write-Host ("  Uygulama ID: {0}" -f $clientId)

  Write-Host ""
  Write-Host "Botun calisacagi sunucunun ID'si (Discord'da Gelistirici Modu acikken sunucuya sag tik > Sunucu ID'sini Kopyala)."
  $guildId = Read-Snowflake "DISCORD_GUILD_ID"

  # Bot o sunucuda mi? Degilse davet linki ve bekleme. Discord'a ulasilamazsa kullaniciya sorulur (akis tikanmasin).
  $invite = "https://discord.com/oauth2/authorize?client_id={0}&scope=bot%20applications.commands&permissions={1}" -f $clientId, $permissions
  $inGuild = $false
  $guildName = ""
  $cancelled = $false
  while (-not $inGuild -and -not $cancelled) {
    $guilds = $null
    try {
      $guilds = @(Invoke-Discord $token "/users/@me/guilds")
    } catch {
      Write-Host "  Sunucu listesi alinamadi (Discord gecici hatasi)."
    }
    if ($guilds -ne $null) {
      $match = $guilds | Where-Object { $_.id -eq $guildId }
      if ($match) {
        $inGuild = $true
        $guildName = $match.name
      } else {
        Write-Host ""
        Write-Host "Bot bu sunucuda degil. Su linki tarayicida ac, sunucuyu sec ve Yetkilendir de:"
        Write-Host ("  " + $invite)
        Write-Host "Sunucuyu yonetme yetkisi olan biri yapmali."
        $answer = Read-Host "Eklendiyse Enter'a bas, vazgecmek icin 'iptal' yaz"
        if ($answer.Trim().ToLower() -eq "iptal") { $cancelled = $true }
      }
    } else {
      Write-Host "Davet linki (bot sunucuda degilse gerekir):"
      Write-Host ("  " + $invite)
      $answer = Read-Host "Bot sunucuya EKLI mi? evet / tekrar dene [t] / iptal"
      $a = $answer.Trim().ToLower()
      if ($a -eq "evet" -or $a -eq "e" -or $a -eq "yes" -or $a -eq "y") { $inGuild = $true; $guildName = "(dogrulanamadi)" }
      elseif ($a -eq "iptal") { $cancelled = $true }
    }
  }
  if ($cancelled) {
    Write-Host "Iptal edildi; hicbir sey degismedi."
    return
  }
  Write-Host ("  Bot sunucuda: {0} ({1})" -f $guildName, $guildId)

  $wipe = (Read-Host "Eski veri (veritabani + resimler) yedeklenip SIFIRLANSIN mi? Yeni sunucu icin 'evet' onerilir (evet/hayir)").Trim().ToLower()

  Write-Host ""
  Write-Host "Bot durduruluyor..."
  Stop-ScheduledTask -TaskName "TPL Bot" -ErrorAction SilentlyContinue
  $botStopped = $true
  Get-Process node -ErrorAction SilentlyContinue | Stop-Process -Force
  Start-Sleep -Seconds 3

  if ($wipe -eq "e" -or $wipe -eq "evet" -or $wipe -eq "y" -or $wipe -eq "yes") {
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

  Set-Location $app
  Write-Host "Komutlar yeni sunucuya kaydediliyor..."
  $registered = $false
  for ($i = 1; $i -le 3; $i++) {
    & node src\deploy-commands.ts
    if ($LASTEXITCODE -eq 0) { $registered = $true; break }
    if ($i -lt 3) {
      Write-Host ("  Kayit basarisiz; {0}. deneme..." -f ($i + 1))
      Start-Sleep -Seconds 5
    }
  }
  if (-not $registered) {
    Write-Host "Komut kaydi basarisiz. Bot sunucuda ve 'applications.commands' izniyle ekli mi? Daha sonra tekrar denemek icin:"
    Write-Host "  cd C:\tpl-bot\app; node src\deploy-commands.ts"
  }
} finally {
  # Script yarida kesilse bile (Ctrl+C, kopan oturum) bot geri baslasin: 21.09.2026'da bot 5 gun kapali kalmisti.
  # PowerShell'de finally icinden return/break olmaz; bu yuzden her sey if/else icinde.
  Write-Host ""
  if ($botStopped) {
    Write-Host "Bot baslatiliyor..."
    Start-ScheduledTask -TaskName "TPL Bot" -ErrorAction SilentlyContinue
    $deadline = (Get-Date).AddSeconds(90)
    $ok = $false
    $badToken = $false
    while ((Get-Date) -lt $deadline -and -not $ok -and -not $badToken) {
      Start-Sleep -Seconds 5
      $tail = Get-Content "$rootdatalogsot.log" -Tail 8 -ErrorAction SilentlyContinue
      if ($tail -match "Discord bagl" -or $tail -match "Discord bağl") { $ok = $true }
      elseif ($tail -match "token gec" -or $tail -match "token geç") { $badToken = $true }
    }
    if ($ok) {
      Write-Host "Bot baglandi. Son satirlar:"
      Get-Content "$rootdatalogsot.log" -Tail 3
      Write-Host ""
      Write-Host "Simdi Discord'da: bot rolunu yonetecegi rollerin USTUNE tasi, sonra /durum, /ayar yetkili-rol | kayitli-rol | kaptan-rol,"
      Write-Host "/panel yetkili -> Kanal Ayarla (Genel / ELO / Ranked), /panel kayit, /panel takim, /panel mac, Kural Karti."
    } elseif ($badToken) {
      Write-Host "Bot token'i kabul etmedi. Portalda Reset Token yapip bu scripti yeniden calistir."
    } else {
      Write-Host "Bot baglantisi dogrulanamadi. Kontrol: Get-Content C:	pl-botdatalogsot.log -Tail 20"
    }
  } else {
    Write-Host "Bot durumu degistirilmedi (islem tamamlanmadi)."
  }
}
