@echo off
title Jarvis (fast)
cd /d "%~dp0"
rem He runs as administrator so his monitor can read CPU temperatures, clocks and power, board fans and voltages,
rem drive health and failed sign-ins. Not admin yet: ask Windows (one Yes) and hand over to the admin window.
net session >nul 2>nul || (powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs" & exit /b)
rem He logs in with the workshop Jarvis's Discord login: run one of the two at a time.
where node >nul 2>nul || (echo [!] Node.js isn't installed. & pause & exit /b 1)
if not exist node_modules (
  echo [*] Installing dependencies...
  call npm install --no-audit --no-fund || (pause & exit /b 1)
)
rem Not set up yet (no .env): the guided setup first. It starts him itself when it's finished.
if not exist .env (
  echo [*] Jarvis isn't set up yet: opening his setup...
  call "%~dp0setup.bat"
  exit /b
)
rem Exiting is a restart: he can restart himself.
set "JARVIS_SUPERVISED=1"
:run
echo [*] Starting Jarvis... (close this window to quit)
node src/index.js
echo [!] Jarvis stopped. Restarting in 3 seconds - close the window to quit.
timeout /t 3 /nobreak >nul
goto run
