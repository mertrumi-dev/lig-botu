# Sunucuda yonetici olarak calistirilir: uc zamanlanmis gorevi kurar (tekrar calistirmak gorevleri yeniler).
#   TPL Bot        -> Windows acilisinda run-bot.cmd (SYSTEM), sure siniri yok
#   TPL Bot Deploy -> her dakika deploy.ps1 (SYSTEM)
#   TPL Bot Backup -> her gun 04:00 (sunucu saati) backup.ps1 (SYSTEM)
$ErrorActionPreference = "Stop"
$root = "C:\tpl-bot"
$deploy = "$root\app\deploy"
$principal = New-ScheduledTaskPrincipal -UserId "SYSTEM" -LogonType ServiceAccount -RunLevel Highest

$botSettings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew -StartWhenAvailable `
  -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1)
Register-ScheduledTask -TaskName "TPL Bot" -Force -Principal $principal -Settings $botSettings `
  -Action (New-ScheduledTaskAction -Execute "$deploy\run-bot.cmd") `
  -Trigger (New-ScheduledTaskTrigger -AtStartup) | Out-Null

$deploySettings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Minutes 20) -MultipleInstances IgnoreNew -StartWhenAvailable `
  -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
$deployTrigger = New-ScheduledTaskTrigger -Once -At (Get-Date).Date -RepetitionInterval (New-TimeSpan -Minutes 1)
$deployArgs = '-NoProfile -ExecutionPolicy Bypass -File "' + $deploy + '\deploy.ps1"'
Register-ScheduledTask -TaskName "TPL Bot Deploy" -Force -Principal $principal -Settings $deploySettings `
  -Action (New-ScheduledTaskAction -Execute "powershell.exe" -Argument $deployArgs) `
  -Trigger $deployTrigger | Out-Null

$backupSettings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Hours 1) -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
$backupArgs = '-NoProfile -ExecutionPolicy Bypass -File "' + $deploy + '\backup.ps1"'
Register-ScheduledTask -TaskName "TPL Bot Backup" -Force -Principal $principal -Settings $backupSettings `
  -Action (New-ScheduledTaskAction -Execute "powershell.exe" -Argument $backupArgs) `
  -Trigger (New-ScheduledTaskTrigger -Daily -At "04:00") | Out-Null

Get-ScheduledTask -TaskName "TPL Bot*" | ForEach-Object { "{0}: {1}" -f $_.TaskName, $_.State }
