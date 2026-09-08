@echo off
REM Update ClipForge to the latest version, keeping your .env and your videos.
REM Double-click this, or run it from a terminal.

setlocal
cd /d "%~dp0"

title ClipForge update

if not exist "scripts\update.mjs" goto :no_project

where node >nul 2>nul
if errorlevel 1 goto :no_node

node scripts\update.mjs %*
set EXITCODE=%ERRORLEVEL%
pause
exit /b %EXITCODE%

:no_project
echo.
echo   This copy of update.bat is on its own - the rest of ClipForge is missing.
echo.
echo   Run it from inside the project folder, next to package.json.
echo.
pause
exit /b 1

:no_node
echo.
echo   Node.js is not installed, and ClipForge needs it.
echo.
echo   Install the LTS version from:  https://nodejs.org
echo.
pause
exit /b 1
