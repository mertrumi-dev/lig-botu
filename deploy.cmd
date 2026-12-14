@echo off
rem Slash komutlarini Discord sunucusuna kaydeder. Komut listesi degistiginde bir kez calistirilir.
cd /d "%~dp0"
set "PATH=C:\Program Files\nodejs;%PATH%"
node src\deploy-commands.ts
echo.
pause
