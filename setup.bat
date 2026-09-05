@echo off
REM ClipForge setup for Windows.
REM
REM Double-click this file, or run it from a terminal. It hands off to
REM scripts\setup.mjs, which holds the actual logic so Windows and Unix do not
REM drift apart.

setlocal
cd /d "%~dp0"

title ClipForge setup

where node >/dev/null 2>nul
if errorlevel 1 goto :no_node

node scripts\setup.mjs %*
set EXITCODE=%ERRORLEVEL%

REM Double-clicking opens a window that would vanish before the message could
REM be read, so hold it open. A terminal run passes --yes and skips this.
if not "%1"=="--yes" pause
exit /b %EXITCODE%

:no_node
echo.
echo   Node.js is not installed, and ClipForge needs it.
echo.
echo   Install the LTS version from:  https://nodejs.org
echo   Then close this window, open a new one, and run setup.bat again.
echo.
echo   Tip: if you have winget, this does it for you:
echo        winget install OpenJS.NodeJS.LTS
echo.
pause
exit /b 1
