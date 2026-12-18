; OpenSteward-Setup.exe: the Windows installer. Built by installer\build.mjs (Inno Setup 6), which hands in:
;   AppVersion   the version in package.json
;   Stage        the folder holding the application as it is installed (program files, packages, Node, Electron)
;   StageConfig  the shipped config\ files (installed only where the owner has none of that name)
;   Out          where OpenSteward-Setup.exe is written
;
; It installs for the signed-in user, without administrator rights, into a folder of their choosing (default
; <user folder>\OpenSteward, which is also where the 1.2.x downloader put its folder copy: installing over one of
; those turns it into the application and keeps everything of the owner's).
; What is the owner's is never written or removed: .env, data\, models\, downloaded tools, and config\ files that exist.
;
; Switches (besides Inno Setup's own /SILENT, /VERYSILENT, /DIR=...):
;   /RELAUNCH      start OpenSteward when the install is done (updates; the application passes it)
;   /NOPORTCHECK   don't treat an assistant answering on this PC as "still running" (tests beside a live one)

#define AppName "OpenSteward"
#define AppExe "OpenSteward.exe"

[Setup]
AppId={{8E5B6C1D-4E57-4B0B-9C64-2F0E6B7A91D3}
AppName={#AppName}
AppVersion={#AppVersion}
AppVerName={#AppName} {#AppVersion}
AppPublisher=OpenSteward
AppPublisherURL=https://github.com/seed0001/jarvis-fast
AppSupportURL=https://github.com/seed0001/jarvis-fast/issues
AppUpdatesURL=https://github.com/seed0001/jarvis-fast/releases
VersionInfoVersion={#AppVersion}
VersionInfoProductName={#AppName}
VersionInfoDescription={#AppName} Setup
DefaultDirName={%USERPROFILE}\{#AppName}
DefaultGroupName={#AppName}
DisableProgramGroupPage=yes
DisableDirPage=no
UsePreviousAppDir=yes
DirExistsWarning=no
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir={#Out}
OutputBaseFilename=OpenSteward-Setup
SetupIconFile=..\branding\icon.ico
UninstallDisplayIcon={app}\{#AppExe}
UninstallDisplayName={#AppName}
WizardStyle=modern
Compression=lzma2/max
SolidCompression=yes
LZMAUseSeparateProcess=yes
CloseApplications=no
MinVersion=10.0.19041
#ifdef SignTool
SignTool={#SignTool}
SignedUninstaller=yes
#endif

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Messages]
WelcomeLabel2=This installs [name/ver] on your PC: a voice-driven assistant you name yourself, that runs your PC and your Discord server.%n%nWhen it is installed, OpenSteward opens its guided setup: naming them, your keys, their voice, and the models you choose.%n%nIf an older OpenSteward is in the folder you pick, it is brought up to date and everything of yours (keys, their memory, models) is kept.
SelectDirLabel3=OpenSteward and everything the assistant keeps (their memory, your settings, the models you download) will live in this folder.
FinishedLabel=OpenSteward is installed. Open it from the Start menu or the desktop icon; its icon by the clock stays while your assistant runs.

[Tasks]
Name: "desktopicon"; Description: "Put an OpenSteward icon on the desktop"; GroupDescription: "Shortcuts:"
Name: "startup"; Description: "Start OpenSteward when I sign in to Windows"; GroupDescription: "Starting:"; Flags: unchecked

[InstallDelete]
; The program files of the version being replaced (a file a new version no longer has must not stay behind), the
; Electron an older folder copy downloaded for its window, and that copy's .bat files. Nothing of the owner's is here.
Type: filesandordirs; Name: "{app}\src"
Type: filesandordirs; Name: "{app}\gui"
Type: filesandordirs; Name: "{app}\setup"
Type: filesandordirs; Name: "{app}\scripts"
Type: filesandordirs; Name: "{app}\node_modules"
Type: filesandordirs; Name: "{app}\resources"
Type: filesandordirs; Name: "{app}\locales"
Type: filesandordirs; Name: "{app}\runtime"
Type: filesandordirs; Name: "{app}\tools\screen\electron"
Type: filesandordirs; Name: "{app}\tools\share\node_modules"
Type: files; Name: "{app}\start.bat"
Type: files; Name: "{app}\setup.bat"
Type: files; Name: "{app}\jarvis-gui.bat"
Type: files; Name: "{app}\google-signin.bat"

[Files]
Source: "stop-running.ps1"; Flags: dontcopy
Source: "{#Stage}\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion
; The shipped persona, voice, rules and other settings files: only where the owner has none of that name, never removed.
Source: "{#StageConfig}\*"; DestDir: "{app}\config"; Flags: recursesubdirs createallsubdirs onlyifdoesntexist uninsneveruninstall

[Icons]
Name: "{group}\{#AppName}"; Filename: "{app}\{#AppExe}"; WorkingDir: "{app}"
Name: "{group}\{#AppName} setup"; Filename: "{app}\{#AppExe}"; Parameters: "--setup"; WorkingDir: "{app}"; Comment: "Keys, voice, models and connections"
Name: "{group}\Uninstall {#AppName}"; Filename: "{uninstallexe}"
Name: "{userdesktop}\{#AppName}"; Filename: "{app}\{#AppExe}"; WorkingDir: "{app}"; Tasks: desktopicon

[Registry]
; The same entry the application's "Start with Windows" switch (the icon by the clock) writes and removes.
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "{#AppName}"; ValueData: """{app}\{#AppExe}"" --hidden"; Tasks: startup
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueName: "{#AppName}"; Flags: dontcreatekey uninsdeletevalue

[Run]
Filename: "{app}\{#AppExe}"; Description: "Open {#AppName} now"; WorkingDir: "{app}"; Flags: nowait postinstall skipifsilent
Filename: "{app}\{#AppExe}"; WorkingDir: "{app}"; Flags: nowait; Check: Relaunch

[Code]
function Relaunch(): Boolean;
var i: Integer;
begin
  Result := False;
  if not WizardSilent() then exit;
  for i := 1 to ParamCount do
    if CompareText(ParamStr(i), '/RELAUNCH') = 0 then Result := True;
end;

function HasParam(const Name: String): Boolean;
var i: Integer;
begin
  Result := False;
  for i := 1 to ParamCount do
    if CompareText(ParamStr(i), Name) = 0 then Result := True;
end;

{ Ends everything running from the folder (stop-running.ps1). True when nothing from it runs any more. }
function StopRunning(const Script, Dir: String): Boolean;
var Code: Integer;
begin
  Result := True;
  if not DirExists(Dir) then exit;
  if Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'),
    '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + Script + '" -Dir "' + RemoveBackslashUnlessRoot(Dir) + '"',
    '', SW_HIDE, ewWaitUntilTerminated, Code) then
    Result := (Code = 0);
end;

{ An assistant answering on this PC (their window's link, 127.0.0.1:4662): one that runs as administrator can't be
  seen or ended from here when this installer doesn't. }
function AssistantAnswers(): Boolean;
var Code: Integer;
begin
  Result := False;
  if Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'),
    '-NoProfile -NonInteractive -Command "$c = New-Object Net.Sockets.TcpClient; try { $c.Connect(''127.0.0.1'', 4662); exit 1 } catch { exit 0 }"',
    '', SW_HIDE, ewWaitUntilTerminated, Code) then
    Result := (Code = 1);
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var Script, Dir: String; Clear: Boolean; Answer: Integer;
begin
  Result := '';
  Dir := ExpandConstant('{app}');
  { Only a folder that already holds an OpenSteward can have one running from it. }
  if not (FileExists(Dir + '\{#AppExe}') or FileExists(Dir + '\src\index.js')) then exit;
  ExtractTemporaryFile('stop-running.ps1');
  Script := ExpandConstant('{tmp}\stop-running.ps1');
  repeat
    Clear := StopRunning(Script, Dir);
    if Clear and (not HasParam('/NOPORTCHECK')) then begin
      Sleep(1500);
      Clear := not AssistantAnswers();
    end;
    if Clear then exit;
    Answer := SuppressibleMsgBox('Your assistant is still running, and this installer can''t stop them (they run as administrator).' + #13#10#13#10 +
      'Quit OpenSteward from its icon by the clock, or close the assistant''s black start.bat window, then choose Retry.',
      mbError, MB_RETRYCANCEL, IDCANCEL);
  until Answer <> IDRETRY;
  Result := 'OpenSteward is still running in ' + Dir + '. Quit it, then run this installer again.';
end;

function InitializeUninstall(): Boolean;
var Script, Dir: String;
begin
  Result := True;
  Dir := ExpandConstant('{app}');
  Script := Dir + '\tools\stop-running.ps1';
  if FileExists(Script) and (not StopRunning(Script, Dir)) then begin
    MsgBox('OpenSteward is still running and couldn''t be stopped. Quit it from its icon by the clock, then uninstall again.', mbError, MB_OK);
    Result := False;
  end;
end;

{ The program is gone; what is the owner's is still there. Asked, never assumed (and never in a quiet uninstall). }
procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var Dir: String;
begin
  if CurUninstallStep <> usPostUninstall then exit;
  Dir := ExpandConstant('{app}');
  if not DirExists(Dir) then exit;
  if UninstallSilent() then exit;
  if MsgBox('OpenSteward is uninstalled.' + #13#10#13#10 +
    'Your assistant''s memory, your keys and settings, and the models you downloaded are still in:' + #13#10 + Dir + #13#10#13#10 +
    'Delete them too? This cannot be undone. Choose No to keep them: installing OpenSteward again into that folder picks up where you left off.',
    mbConfirmation, MB_YESNO or MB_DEFBUTTON2) = IDYES then
    DelTree(Dir, True, True, True);
end;
