param()
$AppRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$Wsh = New-Object -ComObject WScript.Shell
$desk = [Environment]::GetFolderPath('Desktop')
$s = $Wsh.CreateShortcut((Join-Path $desk 'IT Desk.lnk'))
$s.TargetPath = 'wscript.exe'
$s.Arguments = '"' + (Join-Path $AppRoot 'scripts\start-manager-hidden.vbs') + '"'
$s.WorkingDirectory = $AppRoot
$s.IconLocation = 'shell32.dll,220'
$s.Description = 'IT Desk - боты и табло'
$s.Save()
$cmd = 'wscript.exe "' + (Join-Path $AppRoot 'scripts\start-manager-hidden.vbs') + '" --minimized'
New-Item -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Force | Out-Null
Set-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name 'ITDeskManager' -Value $cmd
Write-Host 'Shortcut + autostart installed.'
