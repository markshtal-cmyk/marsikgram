@echo off
setlocal
cd /d "%~dp0"
echo.
echo ========================================
echo  MarsikGram 2 - Windows EXE Builder

echo ========================================
echo.
where node >nul 2>&1 || (echo [ERROR] Install Node.js 22+ from https://nodejs.org && pause && exit /b 1)
where npm >nul 2>&1 || (echo [ERROR] npm not found && pause && exit /b 1)
call npm install
if errorlevel 1 goto :failed
call npm rebuild better-sqlite3
if errorlevel 1 goto :failed
call npm test
if errorlevel 1 goto :failed
call npm run build:web
if errorlevel 1 goto :failed
call npm run build:exe
if errorlevel 1 goto :failed
if not exist "dist\MarsikGram.exe" goto :failed
echo.
echo [SUCCESS] dist\MarsikGram.exe
pause
exit /b 0
:failed
echo.
echo [ERROR] Build did not finish. Check log above.
pause
exit /b 1
