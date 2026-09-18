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
echo [%date% %time%] bot kapandi (cikis kodu %errorlevel%), 10 sn sonra yeniden >> "%LOG%"
waitfor /t 10 TplBotRestart >nul 2>&1
goto loop
