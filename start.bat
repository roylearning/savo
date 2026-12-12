@echo off
setlocal enabledelayedexpansion
title SAVO - Universal Media Downloader

:: 1. Force working directory to this script's directory
cd /d "%~dp0"

echo ====================================================================
echo                   SAVO - Universal Media Downloader
echo                         Save what you love.
echo ====================================================================
echo.

:: 2. Locate or initialize Python environment
set "PY_EXE="
if exist ".venv\Scripts\python.exe" (
    set "PY_EXE=.venv\Scripts\python.exe"
    echo [OK] Using dedicated virtual environment ^(.venv^)
) else (
    where python >nul 2>&1
    if !ERRORLEVEL! EQU 0 (
        echo [INFO] Initializing dedicated virtual environment ^(.venv^)...
        python -m venv --system-site-packages .venv
        if exist ".venv\Scripts\python.exe" (
            set "PY_EXE=.venv\Scripts\python.exe"
            echo [OK] Created .venv with system packages.
        ) else (
            set "PY_EXE=python"
            echo [WARN] Using system Python.
        )
    ) else (
        echo [FATAL ERROR] Python was not found on your system!
        echo Please install Python 3.10+ from https://www.python.org/
        echo Make sure to check 'Add Python to PATH' during installation.
        echo.
        pause
        exit /b 1
    )
)

:: 3. Verify Node.js presence
where node >nul 2>&1
if !ERRORLEVEL! EQU 0 (
    for /f "tokens=*" %%v in ('node --version') do echo [OK] Node.js runtime detected: %%v
) else (
    echo [WARNING] Node.js is not found on PATH.
    echo yt-dlp requires Node.js to interpret modern YouTube signature challenges.
    echo If downloads fail with signature errors, install Node.js from https://nodejs.org/
)

:: 4. Verify frontend build
if not exist "frontend\dist\index.html" (
    echo.
    echo [INFO] First-time setup: Frontend build is missing. Building dashboard...
    cd frontend
    if not exist "node_modules" (
        echo [INFO] Installing frontend npm packages...
        call npm install
    )
    echo [INFO] Compiling React + Tailwind production bundle...
    call npm run build
    cd /d "%~dp0"
    if not exist "frontend\dist\index.html" (
        echo [ERROR] Frontend compilation failed! Check errors above.
        pause
        exit /b 1
    )
    echo [OK] Frontend dashboard built successfully.
)

:: 5. Ensure required Python packages are installed
echo [INFO] Verifying backend dependencies...
"%PY_EXE%" -c "import fastapi, uvicorn, pydantic, yt_dlp, websockets" >nul 2>&1
if !ERRORLEVEL! NEQ 0 (
    echo [INFO] Installing missing Python requirements...
    "%PY_EXE%" -m pip install -r backend\requirements.txt
    if !ERRORLEVEL! NEQ 0 (
        echo [ERROR] Failed to install backend requirements.
        pause
        exit /b 1
    )
)
echo [OK] Backend dependencies verified.

:: 6. Launch the server supervisor
echo.
"%PY_EXE%" run.py
set "SERVER_EXIT=!ERRORLEVEL!"

if exist ".server.intentional_exit" (
    del /f /q ".server.intentional_exit" >nul 2>&1
    echo.
    echo ====================================================================
    echo [OK] SAVO stopped successfully.
    echo ====================================================================
    exit /b 0
)

if !SERVER_EXIT! NEQ 0 (
    echo.
    echo [ERROR] Server exited with an error code: !SERVER_EXIT!
    pause
    exit /b !SERVER_EXIT!
)
