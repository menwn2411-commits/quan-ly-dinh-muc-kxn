@echo off
cd /d "%~dp0"
node -v || (echo Can cai Node.js 24 & pause & exit /b)
set "DEMO=1"
for /f %%i in ('node -p "require('crypto').randomBytes(10).toString('hex')"') do set "ADMIN_PASSWORD=%%i"
echo Tai khoan admin
echo Mat khau thu %ADMIN_PASSWORD%
echo http://127.0.0.1:3210
start "" /b cmd /c "timeout /t 2 >nul & start http://127.0.0.1:3210"
node main.mjs
pause
