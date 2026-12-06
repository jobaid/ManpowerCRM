@echo off
title Manpower CRM - Backup
echo Creating a backup of all Manpower CRM data...
echo.
"%~dp0ManpowerCRM.exe" backup
echo.
pause
