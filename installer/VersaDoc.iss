#define AppName "VersaDoc"
#define AppVersion "1.0.0"

[Setup]
AppId={{A80C7E0C-2AE8-42B5-91E8-1AD4F2A5D98E}}
AppName={#AppName}
AppVersion={#AppVersion}
AppPublisher=VersaDoc
DefaultDirName={localappdata}\Programs\VersaDoc
DefaultGroupName=VersaDoc
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir=dist
OutputBaseFilename=VersaDoc-Setup
UninstallDisplayIcon={app}\VersaDoc.exe
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
CloseApplications=yes
RestartApplications=no
Uninstallable=yes
ChangesEnvironment=no
WizardSizePercent=100
DisableWelcomePage=no
DisableDirPage=no
DisableReadyPage=no
DisableFinishedPage=no

[Languages]
Name: "russian"; MessagesFile: "compiler:Languages\Russian.isl"

[Tasks]
Name: "desktopicon"; Description: "Создать ярлык на рабочем столе"; GroupDescription: "Дополнительные ярлыки:"

[Files]
Source: "VersaDoc.Launcher\bin\Release\net10.0-windows\win-x64\publish\VersaDoc.Launcher.exe"; DestDir: "{app}"; DestName: "VersaDoc.exe"; Flags: ignoreversion
Source: "..\docker-compose.yml"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\deploy\Dockerfile"; DestDir: "{app}\deploy"; Flags: ignoreversion
Source: "..\deploy\db-init.sql"; DestDir: "{app}\deploy"; Flags: ignoreversion
Source: "..\deploy\nginx.conf"; DestDir: "{app}\deploy"; Flags: ignoreversion
Source: "..\db\*"; DestDir: "{app}\db"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "..\scripts\build.sh"; DestDir: "{app}\scripts"; Flags: ignoreversion
Source: "..\scripts\classpath.sh"; DestDir: "{app}\scripts"; Flags: ignoreversion
Source: "..\scripts\run-server.sh"; DestDir: "{app}\scripts"; Flags: ignoreversion
Source: "..\server\src\main\*"; DestDir: "{app}\server\src\main"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "..\web\*"; DestDir: "{app}\web"; Excludes: "node_modules\*,dist\*"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\VersaDoc"; Filename: "{app}\VersaDoc.exe"; WorkingDir: "{app}"
Name: "{autodesktop}\VersaDoc"; Filename: "{app}\VersaDoc.exe"; WorkingDir: "{app}"; Tasks: desktopicon

[Run]
Filename: "{app}\VersaDoc.exe"; Description: "Запустить VersaDoc"; WorkingDir: "{app}"; Flags: postinstall nowait skipifsilent

