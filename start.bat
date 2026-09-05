@echo off
REM Start ClipForge. Run setup.bat first if you have not already.
setlocal
cd /d "%~dp0"
title ClipForge

if not exist ".env" goto :not_setup
if not exist "node_modules" goto :not_setup

echo Starting ClipForge on http://localhost:3000
echo Press Ctrl+C to stop.
echo.
start "" http://localhost:3000
call npm run dev
pause
exit /b %ERRORLEVEL%

:not_setup
echo.
echo   ClipForge has not been set up yet.
echo   Run setup.bat first.
echo.
pause
exit /b 1
