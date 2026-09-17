@echo off
rem Botu başlatır. Çift tıklayarak veya terminalden ".\bot.cmd" ile çalıştırılır.
rem PowerShell script kısıtından ve eski PATH sorunundan etkilenmez.
cd /d "%~dp0"
set "PATH=C:\Program Files\nodejs;%PATH%"
node src\index.ts
echo.
echo Bot kapandi. Pencereyi kapatabilirsiniz.
pause
