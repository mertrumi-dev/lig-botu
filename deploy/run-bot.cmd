@echo off
rem TPL bot calistirici. Zamanlanmis gorev "TPL Bot" bunu Windows acilisinda SYSTEM olarak baslatir.
rem Bot kapanirsa (cokme, deploy sonrasi kill) 10 sn sonra yeniden baslatir. Log: C:\tpl-bot\logs\runner.log
set "PATH=C:\Program Files\nodejs;%PATH%"
set "ROOT=C:\tpl-bot"
set "LOG=%ROOT%\logs\runner.log"
if not exist "%ROOT%\logs" mkdir "%ROOT%\logs"
cd /d "%ROOT%\app"
:loop
rem runner.log 20 MB'i gecerse bir onceki kopyayi ezerek dondur
for %%A in ("%LOG%") do if %%~zA GTR 20000000 move /y "%LOG%" "%LOG%.1" >nul 2>&1
echo [%date% %time%] bot basliyor >> "%LOG%"
node src\index.ts >> "%LOG%" 2>&1
set "CODE=%errorlevel%"
rem 78 = ayar/token hatasi: .env duzelmeden acilmaz, 5 dk bekle. Discord'u bosuna zorlamamak icin.
rem DIKKAT: if blogunun icindeki echo metninde parantez KULLANMA; cmd blogu erken kapatir.
if "%CODE%"=="78" goto badconfig
echo [%date% %time%] bot kapandi, cikis kodu %CODE%, 10 sn sonra yeniden >> "%LOG%"
waitfor /t 10 TplBotRestart >nul 2>&1
goto loop

:badconfig
echo [%date% %time%] bot kapandi - ayar/token hatasi, .env duzeltilene kadar 5 dk aralikla denenecek >> "%LOG%"
waitfor /t 300 TplBotRestart >nul 2>&1
goto loop
