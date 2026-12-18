@echo off
title OpenSteward setup
cd /d "%~dp0"
rem Opens Jarvis's guided setup (setup\server.mjs) in its own window. Run it any time: it shows what is set, lets you
rem change keys, voice, persona and models, and carries on where it stopped.
where node >nul 2>nul || (echo [!] Node.js isn't installed. Get OpenSteward-Setup.exe from the releases page: it installs it for you. & pause & exit /b 1)
if not exist node_modules (
  echo [*] Installing dependencies...
  call npm install --no-audit --no-fund || (pause & exit /b 1)
)
start "OpenSteward setup" /min node setup\server.mjs
