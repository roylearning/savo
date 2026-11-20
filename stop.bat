@echo off
setlocal enabledelayedexpansion
title Stop SAVO

cd /d "%~dp0"

echo ====================================================================
echo                   SAVO — Shutdown Supervisor
echo ====================================================================
echo.

set "STOPPED=0"

:: 1. Try stopping via recorded PID file
if exist ".server.pid" (
    set /p SERVER_PID=<".server.pid"
    if defined SERVER_PID (
        echo [INFO] Found recorded server PID: !SERVER_PID!
        :: Verify that the PID is actually python.exe before killing
        tasklist /FI "PID eq !SERVER_PID!" 2>nul | findstr /i "python" >nul
        if !ERRORLEVEL! EQU 0 (
            echo [INFO] Stopping SAVO (PID !SERVER_PID!)...
            taskkill /F /PID !SERVER_PID! >nul 2>&1
            del /f /q ".server.pid" >nul 2>&1
            set "STOPPED=1"
            echo [OK] Server process stopped cleanly.
        ) else (
            echo [INFO] Process !SERVER_PID! is no longer running or is not Python.
            del /f /q ".server.pid" >nul 2>&1
        )
    )
)

:: 2. Fallback check on port 8000 (only kill if process is python.exe)
for /f "tokens=5" %%a in ('netstat -aon ^| findstr ":8000" ^| findstr "LISTENING"') do (
    set "TARGET_PID=%%a"
    tasklist /FI "PID eq !TARGET_PID!" 2>nul | findstr /i "python" >nul
    if !ERRORLEVEL! EQU 0 (
        echo [INFO] Found active Python server on port 8000 (PID !TARGET_PID!).
        taskkill /F /PID !TARGET_PID! >nul 2>&1
        set "STOPPED=1"
        echo [OK] Terminated server process !TARGET_PID!.
    ) else (
        echo [WARN] Port 8000 is occupied by PID !TARGET_PID!, which is NOT Python. Leaving it untouched.
    )
)

if "!STOPPED!"=="1" (
    echo.
    echo ====================================================================
    echo  SAVO has been stopped successfully.
    echo ====================================================================
) else (
    echo [INFO] No running SAVO server was found.
)

echo.
timeout /t 3 >nul
