@echo off
rem ================================================================
rem  Builds the client package:  release\ManpowerCRM-Windows.zip
rem  (no Docker, no setup: the client extracts it and double-clicks ManpowerCRM.exe)
rem
rem  Needs on THIS build PC: Go 1.22+, Node.js 18+, and PostgreSQL 16 installed
rem  (its program files are copied into the package). Set PGDIR if PostgreSQL
rem  is not in the default folder.
rem ================================================================
setlocal
set "ROOT=%~dp0"
if "%PGDIR%"=="" set "PGDIR=C:\Program Files\PostgreSQL\16"
set "OUT=%ROOT%release\ManpowerCRM"
if not exist "%PGDIR%\bin\pg_ctl.exe" (
  echo PostgreSQL 16 not found in "%PGDIR%". Install it, or set PGDIR to its folder.
  exit /b 1
)
if exist "%ROOT%release" rmdir /s /q "%ROOT%release"
mkdir "%OUT%" || goto :fail

echo [1/4] Building the web app...
pushd "%ROOT%frontend"
if not exist node_modules call npm install || goto :fail
call npm run build || goto :fail
popd
xcopy /e /i /q "%ROOT%frontend\dist" "%OUT%\web" >nul || goto :fail

echo [2/4] Building the server...
pushd "%ROOT%backend"
set CGO_ENABLED=0
go build -ldflags "-s -w" -o "%OUT%\ManpowerCRM.exe" . || goto :fail
popd

echo [3/4] Copying PostgreSQL...
for %%d in (bin lib share) do robocopy "%PGDIR%\%%d" "%OUT%\pgsql\%%d" /e /njh /njs /nfl /ndl /np >nul
if not exist "%OUT%\pgsql\bin\postgres.exe" goto :fail
copy /y "%PGDIR%\server_license.txt" "%OUT%\pgsql\" >nul
rem Visual C++ runtime beside PostgreSQL (app-local) so a fresh Windows needs no extra install
for %%f in (msvcp140.dll vcruntime140.dll vcruntime140_1.dll) do copy /y "%SystemRoot%\System32\%%f" "%OUT%\pgsql\bin\" >nul

echo [4/4] Adding helpers and creating the ZIP...
copy /y "%ROOT%windows\*" "%OUT%\" >nul || goto :fail
tar -a -c -f "%ROOT%release\ManpowerCRM-Windows.zip" -C "%ROOT%release" ManpowerCRM || goto :fail
copy /y "%ROOT%windows\Install-ManpowerCRM.bat" "%ROOT%release\" >nul
echo.
echo Done:  %ROOT%release\ManpowerCRM-Windows.zip
echo.
echo Publish: GitHub ^> Releases ^> Draft a new release ^> attach BOTH files from the release folder:
echo   ManpowerCRM-Windows.zip  and  Install-ManpowerCRM.bat
echo Keep PostgreSQL 16 on this build PC: client data folders are tied to that major version.
exit /b 0

:fail
popd 2>nul
echo.
echo BUILD FAILED - see the messages above.
exit /b 1
