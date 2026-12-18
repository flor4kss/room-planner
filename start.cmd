@echo off
chcp 65001 >nul
cd /d "%~dp0"
if not exist node_modules (
  echo Устанавливаю зависимости...
  call npm install --no-fund --no-audit
)
echo Запускаю планировщик комнаты в браузере...
call npm run dev -- --open
pause
