@echo off
REM Set up the local AI for this machine, automatically:
REM   - reads the graphics card (NVIDIA: CUDA whisper.cpp, NVENC, the model that fits its VRAM)
REM   - downloads whisper.cpp and the large-v3-turbo model
REM   - starts and tunes Ollama, pulls the model, checks it runs 100%% on the GPU
REM   - writes everything into .env
REM Double-click this, or run it from a terminal. Safe to run again.

setlocal
cd /d "%~dp0"

title ClipForge local AI setup

if not exist "scripts\setup-ai.mjs" goto :no_project

where node >nul 2>nul
if errorlevel 1 goto :no_node

node scripts\setup-ai.mjs --auto %*
set EXITCODE=%ERRORLEVEL%
echo.
echo   Restart ClipForge (close it and run start.bat) so it picks up the new settings.
echo.
pause
exit /b %EXITCODE%

:no_project
echo.
echo   This copy of setup-ai.bat is on its own - the rest of ClipForge is missing.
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
