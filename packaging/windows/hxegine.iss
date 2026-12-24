#ifndef BundleDir
  #error Build with tool/build_windows_installer.ps1
#endif
#ifdef TestPackage
  #define AppName "HxEgine Installer Test"
  #define AppId "io.github.otakuweber.hxegine.installer-test"
#else
  #define AppName "HxEgine"
  #define AppId "io.github.otakuweber.hxegine.desktop"
#endif

[Setup]
AppId={#AppId}
AppName={#AppName}
AppVersion={#AppVersion}
AppPublisher=Weber
AppPublisherURL=https://github.com/hirakoxv/HxEgine
AppSupportURL=https://github.com/hirakoxv/HxEgine/issues
DefaultDirName={localappdata}\Programs\{#AppName}
DefaultGroupName={#AppName}
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.17763
OutputDir={#OutputDir}
OutputBaseFilename={#OutputName}
SetupIconFile=..\..\assets\logo.ico
LicenseFile={#BundleDir}\HxEgine-LICENSE.txt
UninstallDisplayIcon={app}\hxegine.exe
VersionInfoVersion={#VersionQuad}
VersionInfoProductName={#AppName}
VersionInfoProductVersion={#VersionQuad}
VersionInfoTextVersion={#AppVersion}
VersionInfoProductTextVersion={#AppVersion}
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
CloseApplications=yes
RestartApplications=no
DisableProgramGroupPage=yes

[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"; Flags: unchecked

; Only immutable build payload belongs here. Engine/config/cache files stay user-owned.
[Files]
Source: "{#BundleDir}\hxegine.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#BundleDir}\*.dll"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#BundleDir}\chess_detection.onnx"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#BundleDir}\native_assets.json"; DestDir: "{app}"; Flags: ignoreversion skipifsourcedoesntexist
Source: "{#BundleDir}\HxEgine-LICENSE.txt"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#BundleDir}\data\*"; DestDir: "{app}\data"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#BundleDir}\licenses\*"; DestDir: "{app}\licenses"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\HxEgine"; Filename: "{app}\hxegine.exe"; WorkingDir: "{app}"
Name: "{autodesktop}\HxEgine"; Filename: "{app}\hxegine.exe"; WorkingDir: "{app}"; Tasks: desktopicon

[Run]
Filename: "{app}\hxegine.exe"; Description: "Launch {#AppName}"; WorkingDir: "{app}"; Flags: nowait postinstall skipifsilent
; In-app updates run this setup silently with /relaunch=1; reopen HxEgine afterwards.
; Other silent installs (scripts, CI) must not start the app.
Filename: "{app}\hxegine.exe"; WorkingDir: "{app}"; Flags: nowait; Check: ShouldRelaunch

[Code]
function ShouldRelaunch: Boolean;
begin
  Result := WizardSilent and (ExpandConstant('{param:relaunch|0}') = '1');
end;
