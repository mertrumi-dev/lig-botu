# Gunluk yedek. Zamanlanmis gorev "TPL Bot Backup" bunu her gun SYSTEM olarak calistirir.
# Veritabani, bot calisirken bile tutarli kopyalanir (Node'un yerlesik SQLite backup API'si); resimler robocopy ile.
# Yedekler C:\tpl-bot\backups\<tarih>\ altinda, 14 gunden eskiler silinir. Log: C:\tpl-bot\logs\backup.log
$ErrorActionPreference = "Continue"
$root = "C:\tpl-bot"
$data = "$root\data"
$logFile = "$root\logs\backup.log"
$env:Path = "C:\Program Files\nodejs;" + $env:Path
function Log($m) { Add-Content -Path $logFile -Value ("[{0}] {1}" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss"), $m) }

$stamp = Get-Date -Format "yyyy-MM-dd_HHmm"
$dest = "$root\backups\$stamp"
New-Item -ItemType Directory -Force -Path $dest | Out-Null

$out = & node "$root\app\deploy\backup-db.js" "$data\lig.sqlite" "$dest\lig.sqlite" 2>&1
if ($LASTEXITCODE -ne 0) {
  Log "VERITABANI YEDEGI BASARISIZ: $out"
} else {
  Log ("veritabani yedeklendi: {0} ({1} KB)" -f "$dest\lig.sqlite", [math]::Round((Get-Item "$dest\lig.sqlite").Length / 1KB))
}

if (Test-Path "$data\uploads") {
  robocopy "$data\uploads" "$dest\uploads" /E /NFL /NDL /NJH /NJS /NP | Out-Null
  if ($LASTEXITCODE -ge 8) { Log "resim yedegi hatali (robocopy kod $LASTEXITCODE)" } else { Log "resimler yedeklendi" }
}

$old = Get-ChildItem "$root\backups" -Directory | Where-Object { $_.CreationTime -lt (Get-Date).AddDays(-14) }
foreach ($d in $old) { Remove-Item $d.FullName -Recurse -Force; Log "eski yedek silindi: $($d.Name)" }
