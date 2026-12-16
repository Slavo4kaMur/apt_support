@echo off
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command ^
  "Remove-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name 'ITDeskManager' -ErrorAction SilentlyContinue; " ^
  "$desk=[Environment]::GetFolderPath('Desktop'); $p=Join-Path $desk 'IT Desk.lnk'; if(Test-Path $p){Remove-Item $p -Force}; " ^
  "Write-Host 'Autostart and shortcut removed. App files were not deleted.'"
pause
