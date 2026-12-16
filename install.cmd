@echo off
cd /d "%~dp0\.."

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js not found. Install Node.js 22.5+ from https://nodejs.org/
  pause
  exit /b 1
)

if not exist node_modules (
  echo Installing dependencies...
  call npm install --no-audit --no-fund
)

if not exist .env (
  copy /Y .env.example .env >nul
  echo .env created. Fill tokens and admin IDs.
)

echo Installing desktop shortcut and autostart...
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command ^
  "$root = (Resolve-Path '.').Path; " ^
  "$Wsh = New-Object -ComObject WScript.Shell; " ^
  "$desk = [Environment]::GetFolderPath('Desktop'); " ^
  "$s = $Wsh.CreateShortcut((Join-Path $desk 'IT Desk.lnk')); " ^
  "$s.TargetPath = 'wscript.exe'; " ^
  "$s.Arguments = '\"' + (Join-Path $root 'scripts\start-manager-hidden.vbs') + '\"'; " ^
  "$s.WorkingDirectory = $root; " ^
  "$s.IconLocation = 'shell32.dll,220'; " ^
  "$s.Description = 'IT Desk - ???? ? ?????'; " ^
  "$s.Save(); " ^
  "$cmd = 'wscript.exe \"' + (Join-Path $root 'scripts\start-manager-hidden.vbs') + '\" --minimized'; " ^
  "New-Item -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Force | Out-Null; " ^
  "Set-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name 'ITDeskManager' -Value $cmd; " ^
  "Write-Host 'Autostart enabled.'"

echo Starting IT Desk manager...
start "" wscript.exe "%cd%\scripts\start-manager-hidden.vbs"
echo Done.
pause
