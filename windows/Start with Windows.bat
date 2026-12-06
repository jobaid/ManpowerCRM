@echo off
set "STARTUP=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup"
(
  echo @echo off
  echo start "Manpower CRM" /min "%~dp0ManpowerCRM.exe" --no-browser
) > "%STARTUP%\Manpower CRM.bat"
echo Done. Manpower CRM will start by itself every time you sign in to Windows.
echo (To undo this, double-click "Stop starting with Windows.bat".)
echo.
pause
