; qord server — Windows installer (dist-all_20261006).
; Compiled from Linux via Wine + ISCC (tools/release/Dockerfile.inno).
; Version comes in as /DQordVersion=… from dist-all.sh (fallback keeps
; the script compilable standalone). The staging dir comes from the
; QORD_WIN_STAGE env var.
; Per-user install (Discord's pattern): no UAC, data under %LOCALAPPDATA%,
; optional login autostart via the user's Startup folder. No Windows
; service — qord is a console app; a service needs a wrapper (future).

#ifndef QordVersion
  #define QordVersion "0.0.0"
#endif
#define SourceStage GetEnv("QORD_WIN_STAGE")

[Setup]
AppId={{7E1B3C62-9D4A-4F0E-8B2A-51C3D9F6A710}}
AppName=qord
AppVersion={#QordVersion}
AppPublisher=qord
AppPublisherURL=https://github.com/rebizu/qord
DefaultDirName={localappdata}\Programs\qord
PrivilegesRequired=lowest
DisableProgramGroupPage=yes
DisableDirPage=no
OutputBaseFilename=qord-server_{#QordVersion}_windows-setup
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
UninstallDisplayIcon={app}\Qord.Sfu.exe
; close a running server so upgrades swap the binary cleanly
CloseApplications=yes
RestartApplications=no

[Tasks]
Name: "desktopicon"; Description: "create a &desktop shortcut"; Flags: unchecked
Name: "autostart"; Description: "start qord when you &log in"; Flags: unchecked

[Files]
Source: "{#SourceStage}\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion

[Icons]
Name: "{autoprograms}\qord"; Filename: "{app}\qord-server.bat"
Name: "{autodesktop}\qord"; Filename: "{app}\qord-server.bat"; Tasks: desktopicon
Name: "{userstartup}\qord"; Filename: "{app}\qord-server.bat"; Tasks: autostart

[Run]
Filename: "{app}\qord-server.bat"; Description: "&Launch qord now"; Flags: nowait postinstall skipifsilent
