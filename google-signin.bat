@echo off
cd /d "%~dp0"
title Jarvis - Google sign-in (whole account)
node scripts\google-signin.mjs
echo.
pause
