@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Token Monitor iOS

where node >nul 2>nul
if errorlevel 1 goto need_node
node -e "process.exit(+process.versions.node.split('.')[0] >= 22 ? 0 : 1)"
if errorlevel 1 goto need_node

echo Installing packages, about 1-2 minutes the first time...
call npm ci --no-fund --no-audit --loglevel=error
if errorlevel 1 goto failed
echo.
node setup.mjs
goto end

:need_node
echo Node.js 22 or newer is required. Install the LTS version, then run setup.bat again.
start https://nodejs.org
goto end

:failed
echo Package install failed. Check the network, then run setup.bat again.

:end
echo.
pause
