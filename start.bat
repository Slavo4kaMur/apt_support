@echo off
chcp 65001 >nul
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js not found. Install Node.js 22.5 or newer: https://nodejs.org/
  pause
  exit /b 1
)

if not exist node_modules (
  echo Installing dependencies...
  call npm install
  if errorlevel 1 (
    echo Failed to install dependencies.
    pause
    exit /b 1
  )
)

if not exist .env (
  copy /Y .env.example .env >nul
  echo Created .env from .env.example.
  echo Fill MAX_BOT_TOKEN and/or TELEGRAM_BOT_TOKEN, admin IDs, then run start.bat again.
  notepad .env
  pause
  exit /b 0
)

echo Starting IT Desk...
echo Dashboard: http://localhost:3000
call npm start
pause
