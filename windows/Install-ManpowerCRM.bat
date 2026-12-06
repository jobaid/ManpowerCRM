@echo off
rem ================================================================
rem  Manpower CRM - Install or Update (Windows 10 / 11)
rem  Double-click. Downloads the latest version from GitHub, installs it
rem  to C:\ManpowerCRM, keeps all existing data, and starts the CRM.
rem ================================================================
title Manpower CRM - Install / Update
setlocal
rem Run from a temporary copy: the update replaces this file in C:\ManpowerCRM while it runs.
if not "%~1"=="--from-temp" (
  copy /y "%~f0" "%TEMP%\Install-ManpowerCRM.bat" >nul
  "%TEMP%\Install-ManpowerCRM.bat" --from-temp
)
set "URL=https://github.com/jobaid/ManpowerCRM/releases/latest/download/ManpowerCRM-Windows.zip"
set "DEST=C:\ManpowerCRM"
if defined MANPOWER_ZIP_URL set "URL=%MANPOWER_ZIP_URL%"
if defined MANPOWER_DIR set "DEST=%MANPOWER_DIR%"
set "ZIP=%TEMP%\ManpowerCRM-Windows.zip"

tasklist /fi "imagename eq ManpowerCRM.exe" 2>nul | find /i "ManpowerCRM.exe" >nul && (
  echo Manpower CRM is running. Close its black window first, then run this again.
  echo.
  pause
  exit /b 1
)

echo.
echo  Downloading the latest Manpower CRM (about 50 MB)...
echo.
curl.exe -L --fail --progress-bar -o "%ZIP%" "%URL%"
if errorlevel 1 (
  echo.
  echo  Download failed. Check the internet connection and try again.
  echo  If the GitHub project is private: download ManpowerCRM-Windows.zip
  echo  from the Releases page in your browser, then Extract All to C:\ instead.
  echo.
  pause
  exit /b 1
)

echo  Installing to %DEST% ...
rem A database left running after a crash would lock its files: stop it first (data is kept).
if exist "%DEST%\pgsql\bin\pg_ctl.exe" if exist "%DEST%\data\pg\PG_VERSION" "%DEST%\pgsql\bin\pg_ctl.exe" stop -m fast -w -D "%DEST%\data\pg" >nul 2>&1
if not exist "%DEST%" mkdir "%DEST%"
tar -xf "%ZIP%" -C "%DEST%" --strip-components=1
if errorlevel 1 (
  echo.
  echo  Could not install. Close Manpower CRM or restart the PC, then run this again.
  echo.
  pause
  exit /b 1
)
del "%ZIP%" 2>nul

rem Desktop shortcut (works with OneDrive-redirected desktops too)
for /f "tokens=2,*" %%a in ('reg query "HKCU\Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders" /v Desktop 2^>nul ^| find "Desktop"') do set "DESKTOP=%%b"
if defined DESKTOP call set "DESKTOP=%DESKTOP%"
if not defined DESKTOP set "DESKTOP=%USERPROFILE%\Desktop"
(
  echo @echo off
  echo start "Manpower CRM" "%DEST%\ManpowerCRM.exe"
) > "%DESKTOP%\Manpower CRM.bat"

echo.
echo  Done! Manpower CRM is installed in %DEST%
echo  Your data (%DEST%\data) and backups are kept.
echo  Next time, start it from "Manpower CRM" on the Desktop.
echo.
if not defined MANPOWER_NO_START start "Manpower CRM" "%DEST%\ManpowerCRM.exe"
pause
exit /b 0
