[Setup]
AppId={{2539B189-F077-47B2-9FE5-33A2166266EF}
AppName=MentorOS
AppVersion={#ReleaseVersion}
AppMutex=Local\MentorOS.Desktop
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
DefaultDirName={localappdata}\Programs\MentorOS
DisableProgramGroupPage=yes
Compression=lzma2
SolidCompression=yes
OutputBaseFilename=MentorOS-{#ReleaseVersion}-Setup-x64
WizardStyle=modern

[Tasks]
Name: voice; Description: "Install offline tutor calls and expressive voices (recommended)"
Name: desktopicon; Description: "Create a desktop shortcut"

[Files]
Source: "{#Payload}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{userprograms}\MentorOS"; Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -WindowStyle Hidden -ExecutionPolicy RemoteSigned -File ""{app}\scripts\launch-windows-app.ps1"""; WorkingDir: "{app}"
Name: "{userdesktop}\MentorOS"; Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -WindowStyle Hidden -ExecutionPolicy RemoteSigned -File ""{app}\scripts\launch-windows-app.ps1"""; WorkingDir: "{app}"; Tasks: desktopicon

[INI]
Filename: "{app}\installer.ini"; Section: "MentorOS"; Key: "Voice"; String: "0"; Flags: uninsdeleteentry
Filename: "{app}\installer.ini"; Section: "MentorOS"; Key: "Voice"; String: "1"; Tasks: voice

[UninstallDelete]
Type: filesandordirs; Name: "{app}\.venv"
Type: files; Name: "{app}\setup.log"
Type: files; Name: "{app}\installer.ini"
Type: files; Name: "{app}\runtime-ready.txt"
Type: files; Name: "{app}\reports\model.txt"
Type: dirifempty; Name: "{app}\reports"
