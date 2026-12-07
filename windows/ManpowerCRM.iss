; Manpower CRM - Windows installer (Inno Setup 6). Built by build-windows-package.bat.
; Produces release\ManpowerCRM-Setup.exe. The same installer installs a new copy or updates an existing one.

#ifndef AppVersion
  #define AppVersion "1.0.0"
#endif

[Setup]
; Never change AppId: Windows uses it to recognise updates of the same program.
AppId={{49D9F855-330D-47BF-AC1C-E854F57C5657}
AppName=Manpower CRM
AppVersion={#AppVersion}
AppVerName=Manpower CRM {#AppVersion}
AppPublisher=Manpower CRM
DefaultDirName={sd}\ManpowerCRM
DefaultGroupName=Manpower CRM
DisableProgramGroupPage=yes
UsePreviousAppDir=yes
#ifdef TestMode
; Test build only (build script never sets TestMode): installs without admin rights with preset answers.
PrivilegesRequired=lowest
#else
PrivilegesRequired=admin
#endif
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
WizardStyle=modern
Compression=lzma2/max
SolidCompression=yes
OutputDir=..\release
OutputBaseFilename=ManpowerCRM-Setup
UninstallDisplayIcon={app}\ManpowerCRM.exe
UninstallDisplayName=Manpower CRM

[Files]
Source: "..\release\ManpowerCRM\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion

[Dirs]
; The CRM runs as a normal user: it must be able to write its database, uploads and backups.
Name: "{app}\data"; Permissions: users-modify
Name: "{app}\backups"; Permissions: users-modify

[Tasks]
Name: "desktopicon"; Description: "Create a Desktop shortcut"
Name: "autostart"; Description: "Start Manpower CRM automatically when Windows starts"
Name: "firewall"; Description: "Let other office computers open the CRM (adds a Windows Firewall rule)"
Name: "emptydb"; Description: "Start with an empty database (remove the 3 sample candidates)"; Check: IsNewInstall

[Icons]
Name: "{group}\Manpower CRM"; Filename: "{app}\ManpowerCRM.exe"; WorkingDir: "{app}"
Name: "{group}\Back up Manpower CRM"; Filename: "{app}\Backup.bat"; WorkingDir: "{app}"
Name: "{group}\Manpower CRM folder"; Filename: "{app}"
Name: "{group}\Read me first"; Filename: "{app}\README-FIRST.txt"
Name: "{group}\Uninstall Manpower CRM"; Filename: "{uninstallexe}"
Name: "{autodesktop}\Manpower CRM"; Filename: "{app}\ManpowerCRM.exe"; WorkingDir: "{app}"; Tasks: desktopicon
Name: "{autostartup}\Manpower CRM"; Filename: "{app}\ManpowerCRM.exe"; Parameters: "--no-browser"; WorkingDir: "{app}"; Flags: runminimized; Tasks: autostart

[Run]
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall delete rule name=""Manpower CRM"""; Flags: runhidden; Tasks: firewall
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall add rule name=""Manpower CRM"" dir=in action=allow program=""{app}\ManpowerCRM.exe"" enable=yes profile=private,domain"; Flags: runhidden; Tasks: firewall
Filename: "{app}\ManpowerCRM.exe"; Description: "Start Manpower CRM now"; WorkingDir: "{app}"; Flags: postinstall nowait skipifsilent runasoriginaluser

[UninstallRun]
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall delete rule name=""Manpower CRM"""; Flags: runhidden; RunOnceId: "DelFirewallRule"

[Code]
var
  AccountPage, DbPage: TInputQueryWizardPage;
  UpgradeNoticeShown: Boolean;

function IsUpgrade: Boolean;
begin
  Result := FileExists(ExpandConstant('{app}\data\config.json'));
end;

function IsNewInstall: Boolean;
begin
  Result := not IsUpgrade;
end;

function JsonEscape(const S: String): String;
var
  I: Integer;
begin
  Result := '';
  for I := 1 to Length(S) do
    if S[I] = '\' then Result := Result + '\\'
    else if S[I] = '"' then Result := Result + '\"'
    else Result := Result + S[I];
end;

function IsValidEmail(const S: String): Boolean;
var
  At: Integer;
  Domain: String;
begin
  At := Pos('@', S);
  Domain := Copy(S, At + 1, Length(S));
  Result := (At > 1) and (Pos(' ', S) = 0) and (Pos('@', Domain) = 0) and (Pos('.', Domain) > 1) and (Copy(S, Length(S), 1) <> '.');
end;

function Fail(const Msg: String): Boolean;
begin
  MsgBox(Msg, mbError, MB_OK);
  Result := False;
end;

procedure InitializeWizard;
begin
  AccountPage := CreateInputQueryPage(wpSelectDir,
    'Administrator account',
    'Create the main login for Manpower CRM.',
    'This person is the Super Admin: they manage the agency settings and log in with this email and password. Use at least 8 characters and keep the password safe.');
  AccountPage.Add('Full name:', False);
  AccountPage.Add('Login email:', False);
  AccountPage.Add('Password:', True);
  AccountPage.Add('Confirm password:', True);
  AccountPage.Values[0] := 'Administrator';

  DbPage := CreateInputQueryPage(AccountPage.ID,
    'Database and network',
    'Database password and web address.',
    'Leave the database password empty and the installer creates a strong one automatically (recommended). ' +
    'The database is only reachable from this computer. Other office computers open the CRM at http://<this computer''s IP address>:<web port>.');
  DbPage.Add('Database password (optional):', True);
  DbPage.Add('Confirm database password:', True);
  DbPage.Add('Web port:', False);
  DbPage.Values[2] := '8080';
#ifdef TestMode
  AccountPage.Values[0] := '{#TestName}';
  AccountPage.Values[1] := '{#TestEmail}';
  AccountPage.Values[2] := '{#TestPassword}';
  AccountPage.Values[3] := '{#TestPassword}';
  DbPage.Values[0] := '{#TestDbPassword}';
  DbPage.Values[1] := '{#TestDbPassword}';
  DbPage.Values[2] := '{#TestPort}';
#endif
end;

procedure CurPageChanged(CurPageID: Integer);
begin
  if (CurPageID = AccountPage.ID) and IsUpgrade and not UpgradeNoticeShown then
  begin
    UpgradeNoticeShown := True;
    AccountPage.SubCaptionLabel.Caption := 'Manpower CRM is already installed here and all its data will be kept. ' +
      'Leave these fields EMPTY to keep the current administrator login, or fill them in to replace its name, email and password.';
    AccountPage.Values[0] := '';
    DbPage.SubCaptionLabel.Caption := 'Leave everything empty to keep the current database password and web port. ' +
      'Fill in a database password only if you want to change it.';
    DbPage.Values[2] := '';
  end;
end;

function NextButtonClick(CurPageID: Integer): Boolean;
var
  Email, Pw, Port: String;
begin
  Result := True;
  if CurPageID = AccountPage.ID then
  begin
    Email := Trim(AccountPage.Values[1]);
    Pw := AccountPage.Values[2];
    if IsUpgrade and (Email = '') and (Pw = '') then Exit;
    if Trim(AccountPage.Values[0]) = '' then begin Result := Fail('Please enter the administrator''s full name.'); Exit; end;
    if not IsValidEmail(Email) then begin Result := Fail('Please enter a valid login email, for example admin@youragency.com.'); Exit; end;
    if Length(Pw) < 8 then begin Result := Fail('The password must be at least 8 characters long.'); Exit; end;
    if Length(Pw) > 72 then begin Result := Fail('The password must be at most 72 characters long.'); Exit; end;
    if Pw <> AccountPage.Values[3] then begin Result := Fail('The two passwords do not match. Please type them again.'); Exit; end;
  end;
  if CurPageID = DbPage.ID then
  begin
    Pw := DbPage.Values[0];
    if (Pw <> '') and ((Length(Pw) < 8) or (Length(Pw) > 100)) then begin Result := Fail('The database password must be 8 to 100 characters long, or leave it empty.'); Exit; end;
    if Pw <> DbPage.Values[1] then begin Result := Fail('The two database passwords do not match.'); Exit; end;
    Port := Trim(DbPage.Values[2]);
    if ((Port <> '') or IsNewInstall) and ((StrToIntDef(Port, 0) < 1) or (StrToIntDef(Port, 0) > 65535)) then
    begin Result := Fail('The web port must be a number from 1 to 65535 (8080 is fine).'); Exit; end;
  end;
end;

function UpdateReadyMemo(Space, NewLine, MemoUserInfoInfo, MemoDirInfo, MemoTypeInfo, MemoComponentsInfo, MemoGroupInfo, MemoTasksInfo: String): String;
var
  Admin, DbPw, Port: String;
begin
  if Trim(AccountPage.Values[1]) <> '' then Admin := Trim(AccountPage.Values[1]) + ' (' + Trim(AccountPage.Values[0]) + ')'
  else Admin := 'keep the current administrator';
  if DbPage.Values[0] <> '' then DbPw := 'set by you'
  else if IsUpgrade then DbPw := 'keep the current password'
  else DbPw := 'create a strong password automatically';
  if Trim(DbPage.Values[2]) <> '' then Port := Trim(DbPage.Values[2]) else Port := 'keep the current port';
  Result := MemoDirInfo + NewLine + NewLine +
    'Administrator login:' + NewLine + Space + Admin + NewLine + NewLine +
    'Database password:' + NewLine + Space + DbPw + NewLine + NewLine +
    'Web port:' + NewLine + Space + Port + NewLine + NewLine + MemoTasksInfo;
end;

procedure StopCRM;
var
  RC: Integer;
begin
  Exec(ExpandConstant('{sys}\taskkill.exe'), '/F /IM ManpowerCRM.exe', '', SW_HIDE, ewWaitUntilTerminated, RC);
  if FileExists(ExpandConstant('{app}\pgsql\bin\pg_ctl.exe')) and FileExists(ExpandConstant('{app}\data\pg\PG_VERSION')) then
    Exec(ExpandConstant('{app}\pgsql\bin\pg_ctl.exe'), 'stop -m fast -w -D "' + ExpandConstant('{app}\data\pg') + '"', '', SW_HIDE, ewWaitUntilTerminated, RC);
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  StopCRM; // an update replaces program files that the running CRM and its database keep open
  Result := '';
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  SetupFile, Json: String;
  RC: Integer;
begin
  if CurStep <> ssPostInstall then Exit;
  SetupFile := ExpandConstant('{app}\data\setup.json');
  Json := '{"admin_name":"' + JsonEscape(Trim(AccountPage.Values[0])) + '",' +
          '"admin_email":"' + JsonEscape(Trim(AccountPage.Values[1])) + '",' +
          '"admin_password":"' + JsonEscape(AccountPage.Values[2]) + '",' +
          '"db_password":"' + JsonEscape(DbPage.Values[0]) + '",' +
          '"port":"' + JsonEscape(Trim(DbPage.Values[2])) + '",' +
          '"remove_samples":';
  if WizardIsTaskSelected('emptydb') then Json := Json + 'true}' else Json := Json + 'false}';
  if not SaveStringsToUTF8File(SetupFile, [Json], False) then
  begin
    MsgBox('Could not write ' + SetupFile, mbError, MB_OK);
    Exit;
  end;
  WizardForm.StatusLabel.Caption := 'Setting up the database (this can take a minute)...';
  // Runs as the signed-in user (not as administrator), the same way the CRM itself runs later.
  if not ExecAsOriginalUser(ExpandConstant('{app}\ManpowerCRM.exe'), 'setup "' + SetupFile + '"', ExpandConstant('{app}'), SW_HIDE, ewWaitUntilTerminated, RC) then RC := -1;
  DeleteFile(SetupFile); // holds passwords; the program deletes it too
  if RC <> 0 then
    MsgBox('Manpower CRM was installed, but the database setup did not finish.' + #13#10 + #13#10 +
           'Details are in:' + #13#10 + ExpandConstant('{app}\data\setup.log') + #13#10 + #13#10 +
           'Run this installer again, or send that file to your developer.', mbError, MB_OK);
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if CurUninstallStep = usUninstall then StopCRM;
  if (CurUninstallStep = usPostUninstall) and DirExists(ExpandConstant('{app}\data')) and not UninstallSilent then
    if MsgBox('Also DELETE all Manpower CRM data?' + #13#10 + #13#10 +
              'This removes the database, uploaded files and backups in ' + ExpandConstant('{app}') + '.' + #13#10 + #13#10 +
              'Choose No to keep the data (for example to reinstall later).', mbConfirmation, MB_YESNO or MB_DEFBUTTON2) = IDYES then
    begin
      DelTree(ExpandConstant('{app}\data'), True, True, True);
      DelTree(ExpandConstant('{app}\backups'), True, True, True);
      RemoveDir(ExpandConstant('{app}'));
    end;
end;
