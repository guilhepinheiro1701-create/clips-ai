@echo off
REM ClipForge setup for Windows.
REM
REM Double-click this file, or run it from a terminal. It hands off to
REM scripts\setup.mjs, which holds the actual logic so Windows and Unix do not
REM drift apart.

setlocal
cd /d "%~dp0"

title ClipForge setup

REM Downloading this file on its own is an easy mistake to make, and without
REM this check it ends in a Node stack trace about a missing module.
if not exist "scripts\setup.mjs" goto :no_project

REM Redirect to nul, not /dev/null: cmd.exe reads the latter as a path and
REM prints "The system cannot find the path specified" before carrying on.
where node >nul 2>nul
if errorlevel 1 goto :no_node

node scripts\setup.mjs %*
set EXITCODE=%ERRORLEVEL%

REM Double-clicking opens a window that would vanish before the message could
REM be read, so hold it open. A terminal run passes --yes and skips this.
if not "%1"=="--yes" pause
exit /b %EXITCODE%

:no_project
echo.
echo   This copy of setup.bat is on its own - the rest of ClipForge is missing.
echo.
echo   setup.bat has to sit inside the project folder, next to package.json.
echo   Download the whole project (on GitHub: Code, then Download ZIP) and
echo   extract it, or clone it with git, then run setup.bat from in there.
echo.
echo   Looked in: %CD%
echo.
pause
exit /b 1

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
