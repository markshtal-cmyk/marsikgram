@echo off
cd /d "%~dp0"
if not exist "node_modules" call npm install
call npm run build:web
if errorlevel 1 (pause & exit /b 1)
call npm start
pause
