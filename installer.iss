; IT Desk - installer script (Inno Setup 6)
; Build: iscc installer.iss

#define AppName "IT Desk"
#define AppVersion "1.0.0"
#define AppPublisher "IT Desk"

[Setup]
AppId={{C8D5E9A2-7D2B-4E9A-9F3D-0A2D8F11C001}
AppName={#AppName}
AppVersion={#AppVersion}
AppPublisher={#AppPublisher}
DefaultDirName={localappdata}\Programs\IT Desk
DefaultGroupName={#AppName}
DisableProgramGroupPage=yes
OutputDir=dist
OutputBaseFilename=IT-Desk-Setup
Compression=lzma
SolidCompression=yes
WizardStyle=modern
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible

[Languages]
Name: "russian"; MessagesFile: "compiler:Languages\Russian.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked
Name: "autostart"; Description: "Запускать IT Desk при входе в Windows"; GroupDescription: "Автозапуск:"

[Dirs]
Name: "{app}\sounds"

[Files]
Source: "src\*"; DestDir: "{app}\src"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "public\*"; DestDir: "{app}\public"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "public-tv\*"; DestDir: "{app}\public-tv"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "public-tv-newyear\*"; DestDir: "{app}\public-tv-newyear"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "scripts\*"; DestDir: "{app}\scripts"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "certs\*"; DestDir: "{app}\certs"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "sounds\*"; DestDir: "{app}\sounds"; Flags: ignoreversion
Source: "package.json"; DestDir: "{app}"; Flags: ignoreversion
Source: "package-lock.json"; DestDir: "{app}"; Flags: ignoreversion
Source: "tsconfig.json"; DestDir: "{app}"; Flags: ignoreversion
Source: ".env.example"; DestDir: "{app}"; Flags: ignoreversion
Source: "README.md"; DestDir: "{app}"; Flags: ignoreversion
Source: "INSTALL_WINDOWS.md"; DestDir: "{app}"; Flags: ignoreversion
Source: "install.cmd"; DestDir: "{app}"; Flags: ignoreversion
Source: "uninstall-autostart.cmd"; DestDir: "{app}"; Flags: ignoreversion
Source: "start.bat"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{group}\IT Desk"; Filename: "wscript.exe"; Parameters: """{app}\scripts\start-manager-hidden.vbs"""; WorkingDir: "{app}"
Name: "{group}\Открыть табло"; Filename: "http://localhost:3000"
Name: "{group}\Удалить автозапуск"; Filename: "{app}\uninstall-autostart.cmd"; WorkingDir: "{app}"
Name: "{autodesktop}\IT Desk"; Filename: "wscript.exe"; Parameters: """{app}\scripts\start-manager-hidden.vbs"""; WorkingDir: "{app}"; Tasks: desktopicon

[Registry]
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "ITDeskManager"; ValueData: "wscript.exe ""{app}\scripts\start-manager-hidden.vbs"" --minimized"; Flags: uninsdeletevalue; Tasks: autostart

[Run]
Filename: "https://nodejs.org/"; Description: "Открыть сайт Node.js (нужен Node.js 22.5+)"; Flags: postinstall shellexec runasoriginaluser unchecked
Filename: "{app}\install.cmd"; Parameters: "--no-pause"; WorkingDir: "{app}"; Description: "Установить зависимости и запустить IT Desk"; Flags: postinstall nowait runasoriginaluser

[UninstallRun]
Filename: "powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -Command ""Get-CimInstance Win32_Process -Filter \""Name='node.exe'\"" | Where-Object {{ $_.CommandLine -like '*it*d*launch.mjs*' -or $_.CommandLine -like '*scripts\launch.mjs*' }} | ForEach-Object {{ Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }}"""; Flags: runhidden

[UninstallDelete]
Type: filesandordirs; Name: "{app}\node_modules"
