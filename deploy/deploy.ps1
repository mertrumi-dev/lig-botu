# Otomatik guncelleme. Zamanlanmis gorev "TPL Bot Deploy" bunu her dakika SYSTEM olarak calistirir.
# GitHub'daki main dalinda yeni commit varsa: kodu ceker, gerekiyorsa paketleri kurar ve komutlari kaydeder,
# botu kapatir (run-bot.cmd dongusu 10 sn icinde yeni kodla acar). Log: C:\tpl-bot\logs\deploy.log
$ErrorActionPreference = "Continue"
$root = "C:\tpl-bot"
$app = "$root\app"
$logFile = "$root\logs\deploy.log"
$lock = "$root\logs\deploy.lock"
$env:Path = "C:\Program Files\nodejs;C:\Program Files\Git\cmd;C:\Windows\System32\OpenSSH;" + $env:Path

function Log($m) { Add-Content -Path $logFile -Value ("[{0}] {1}" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss"), $m) }

# Ayni anda iki deploy calismasin; 15 dk'dan eski kilit takili sayilir
if ((Test-Path $lock) -and (((Get-Date) - (Get-Item $lock).LastWriteTime) -lt [TimeSpan]::FromMinutes(15))) { exit 0 }
New-Item -ItemType File -Force -Path $lock | Out-Null
try {
  Set-Location $app
  git fetch --quiet origin main 2>&1 | Out-Null
  if ($LASTEXITCODE -ne 0) { Log "git fetch basarisiz (kod $LASTEXITCODE)"; exit 1 }
  $local = (git rev-parse HEAD).Trim()
  $remote = (git rev-parse origin/main).Trim()
  if ($local -eq $remote) { exit 0 }

  Log "Yeni surum: $($local.Substring(0,7)) -> $($remote.Substring(0,7))"
  $changed = @(git diff --name-only $local $remote)
  git reset --hard --quiet origin/main
  if ($LASTEXITCODE -ne 0) { Log "git reset basarisiz"; exit 1 }

  if ($changed -match '^package(-lock)?\.json$') {
    Log "package.json degisti: npm ci"
    npm.cmd ci --omit=dev --no-audit --no-fund 2>&1 | Out-Null
    if ($LASTEXITCODE -ne 0) { Log "npm ci basarisiz (kod $LASTEXITCODE)" }
  }
  if ($changed -match '^src/discord/commands/|^src/deploy-commands\.ts$') {
    Log "komut tanimlari degisti: Discord'a kayit"
    node src\deploy-commands.ts 2>&1 | ForEach-Object { Log "  $_" }
  }

  Log "bot yeniden baslatiliyor"
  Get-Process node -ErrorAction SilentlyContinue | Stop-Process -Force
  $task = Get-ScheduledTask -TaskName "TPL Bot" -ErrorAction SilentlyContinue
  if ($task -and $task.State -ne "Running") { Start-ScheduledTask -TaskName "TPL Bot"; Log "TPL Bot gorevi calismiyordu, baslatildi" }
  Log "deploy tamam: $($remote.Substring(0,7)) - degisen dosya sayisi: $($changed.Count)"
} finally {
  Remove-Item $lock -Force -ErrorAction SilentlyContinue
}
