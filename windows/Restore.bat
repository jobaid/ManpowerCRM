@echo off
title Manpower CRM - Restore
if "%~1"=="" (
  echo To restore: close Manpower CRM, open the "backups" folder,
  echo then drag one backup folder onto this Restore.bat file.
  echo.
  pause
  exit /b
)
"%~dp0ManpowerCRM.exe" restore "%~1"
echo.
pause
