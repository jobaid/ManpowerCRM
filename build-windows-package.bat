@echo off
rem ================================================================
rem  Builds the client installer:  release\ManpowerCRM-Setup.exe
rem  Usage:  build-windows-package.bat [version]     e.g.  build-windows-package.bat 1.1.0
rem
rem  Needs on THIS build PC: Go 1.22+, Node.js 18+, PostgreSQL 16 (its program
rem  files are copied into the package; set PGDIR if not in the default folder)
rem  and Inno Setup 6 (winget install JRSoftware.InnoSetup).
rem ================================================================
setlocal
set "ROOT=%~dp0"
set "VERSION=%~1"
if "%VERSION%"=="" set "VERSION=1.0.0"
if "%PGDIR%"=="" set "PGDIR=C:\Program Files\PostgreSQL\16"
set "OUT=%ROOT%release\ManpowerCRM"
set "ISCC="
for %%p in ("%LOCALAPPDATA%\Programs\Inno Setup 6\ISCC.exe" "%ProgramFiles(x86)%\Inno Setup 6\ISCC.exe" "%ProgramFiles%\Inno Setup 6\ISCC.exe") do if exist %%p set "ISCC=%%~p"
if not exist "%PGDIR%\bin\pg_ctl.exe" (
  echo PostgreSQL 16 not found in "%PGDIR%". Install it, or set PGDIR to its folder.
  exit /b 1
)
if not defined ISCC (
  echo Inno Setup 6 not found. Install it with:  winget install JRSoftware.InnoSetup
  exit /b 1
)
if exist "%ROOT%release" rmdir /s /q "%ROOT%release"
mkdir "%OUT%" || goto :fail

echo [1/5] Building the web app...
pushd "%ROOT%frontend"
if not exist node_modules call npm install || goto :fail
call npm run build || goto :fail
popd
xcopy /e /i /q "%ROOT%frontend\dist" "%OUT%\web" >nul || goto :fail

echo [2/5] Building the server...
pushd "%ROOT%backend"
set CGO_ENABLED=0
go build -ldflags "-s -w" -o "%OUT%\ManpowerCRM.exe" . || goto :fail
popd

echo [3/5] Copying PostgreSQL...
for %%d in (bin lib share) do robocopy "%PGDIR%\%%d" "%OUT%\pgsql\%%d" /e /njh /njs /nfl /ndl /np >nul
if not exist "%OUT%\pgsql\bin\postgres.exe" goto :fail
copy /y "%PGDIR%\server_license.txt" "%OUT%\pgsql\" >nul
rem Visual C++ runtime beside PostgreSQL (app-local) so a fresh Windows needs no extra install
for %%f in (msvcp140.dll vcruntime140.dll vcruntime140_1.dll) do copy /y "%SystemRoot%\System32\%%f" "%OUT%\pgsql\bin\" >nul

echo [4/5] Adding helpers...
for %%f in (Backup.bat Restore.bat README-FIRST.txt) do copy /y "%ROOT%windows\%%f" "%OUT%\" >nul || goto :fail

echo [5/5] Building the installer (version %VERSION%)...
"%ISCC%" /Q /DAppVersion=%VERSION% "%ROOT%windows\ManpowerCRM.iss" || goto :fail
echo.
echo Done:  %ROOT%release\ManpowerCRM-Setup.exe
echo.
echo Publish: GitHub ^> Releases ^> Draft a new release (tag v%VERSION%) ^> attach ManpowerCRM-Setup.exe ^> Publish.
echo Keep PostgreSQL 16 on this build PC: client data folders are tied to that major version.
exit /b 0

:fail
popd 2>nul
echo.
echo BUILD FAILED - see the messages above.
exit /b 1
