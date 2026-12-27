@echo off
setlocal
title SAVO - Launcher

:: 1. Resolve project directories (handles paths with spaces)
set "BACKEND_DIR=%~dp0"
if "%BACKEND_DIR:~-1%"=="\" set "BACKEND_DIR=%BACKEND_DIR:~0,-1%"
for %%I in ("%BACKEND_DIR%\..") do set "PARENT_DIR=%%~fI"
set "FRONTEND_DIR=%PARENT_DIR%\savo-aistudio"

cd /d "%BACKEND_DIR%"

echo ====================================================================
echo                   SAVO - Universal Media Downloader
echo                         Save what you love.
echo ====================================================================
echo.
echo Backend:  "%BACKEND_DIR%" ^(http://127.0.0.1:8000^)
echo Frontend: "%FRONTEND_DIR%" ^(http://127.0.0.1:3000^)
echo.

:: 2. Verify new savo-aistudio frontend exists
if not exist "%FRONTEND_DIR%\package.json" (
    echo [FATAL ERROR] New frontend not found at:
    echo   "%FRONTEND_DIR%"
    echo Make sure the savo-aistudio folder is beside "my yt downloader".
    echo.
    pause
    exit /b 1
)

:: 3. Locate or initialize Python environment
set "PY_EXE="
if exist "%BACKEND_DIR%\.venv\Scripts\python.exe" (
    set "PY_EXE=%BACKEND_DIR%\.venv\Scripts\python.exe"
    echo [OK] Using dedicated virtual environment ^(.venv^)
) else (
    where python >nul 2>&1
    if errorlevel 1 (
        echo [FATAL ERROR] Python was not found on your system!
        echo Please install Python 3.10+ from https://www.python.org/
        echo Make sure to check 'Add Python to PATH' during installation.
        echo.
        pause
        exit /b 1
    )
    echo [INFO] Initializing dedicated virtual environment ^(.venv^)...
    python -m venv --system-site-packages "%BACKEND_DIR%\.venv"
    if exist "%BACKEND_DIR%\.venv\Scripts\python.exe" (
        set "PY_EXE=%BACKEND_DIR%\.venv\Scripts\python.exe"
        echo [OK] Created .venv with system packages.
    ) else (
        for /f "delims=" %%P in ('where python') do if not defined PY_EXE set "PY_EXE=%%P"
        echo [WARN] Using system Python: "%PY_EXE%"
    )
)

:: 4. Verify Node.js presence
where node >nul 2>&1
if errorlevel 1 (
    echo [FATAL ERROR] Node.js was not found on PATH!
    echo Node.js is required to run the savo-aistudio Vite frontend and yt-dlp.
    echo Install Node.js from https://nodejs.org/
    echo.
    pause
    exit /b 1
)
for /f "tokens=*" %%v in ('node --version') do echo [OK] Node.js runtime detected: %%v

:: 5. Ensure backend Python dependencies are installed
echo [INFO] Verifying backend dependencies...
"%PY_EXE%" -c "import fastapi, uvicorn, pydantic, yt_dlp, websockets" >nul 2>&1
if errorlevel 1 (
    echo [INFO] Installing missing Python requirements...
    "%PY_EXE%" -m pip install -r "%BACKEND_DIR%\backend\requirements.txt"
    if errorlevel 1 (
        echo [ERROR] Failed to install backend requirements.
        pause
        exit /b 1
    )
)
echo [OK] Backend dependencies verified.

:: 6. Ensure new frontend dependencies are installed (never touches old frontend)
if not exist "%FRONTEND_DIR%\node_modules\.bin\vite.cmd" (
    echo [INFO] Installing savo-aistudio frontend packages...
    pushd "%FRONTEND_DIR%"
    call npm install --legacy-peer-deps
    set "NPM_ERR=%ERRORLEVEL%"
    popd
    if not "%NPM_ERR%"=="0" (
        echo [ERROR] Failed to install savo-aistudio npm dependencies.
        pause
        exit /b 1
    )
)
echo [OK] New frontend ^(savo-aistudio^) dependencies verified.
echo.

:: 7. Check and start FastAPI backend on port 8000 (skip if already running)
set "BACKEND_STATUS=STOPPED"
powershell -NoProfile -Command "$c = $false; try { $tc = New-Object Net.Sockets.TcpClient; $tc.Connect('127.0.0.1', 8000); $c = $true; $tc.Close() } catch {}; if (-not $c) { exit 0 }; try { $r = Invoke-WebRequest -Uri 'http://127.0.0.1:8000/health' -UseBasicParsing -TimeoutSec 2; if ($r.StatusCode -eq 200 -and $r.Content -match 'SAVO') { exit 10 } } catch {}; exit 20"
set "BE_RC=%ERRORLEVEL%"
if "%BE_RC%"=="10" (
    set "BACKEND_STATUS=RUNNING"
    echo [OK] FastAPI backend is already running on http://127.0.0.1:8000 ^(reusing^).
) else if "%BE_RC%"=="20" (
    echo [ERROR] Port 8000 is already occupied by a non-SAVO or unresponsive process.
    echo Please stop that process or run stop.bat before launching SAVO.
    pause
    exit /b 1
) else (
    echo [INFO] Starting FastAPI backend on http://127.0.0.1:8000...
    start "SAVO Backend - Port 8000" /D "%BACKEND_DIR%" "%PY_EXE%" -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8000
)

:: 8. Check and start NEW Vite frontend (savo-aistudio) on port 3000 (skip if already running)
set "FRONTEND_STATUS=STOPPED"
powershell -NoProfile -Command "$c = $false; try { $tc = New-Object Net.Sockets.TcpClient; $tc.Connect('127.0.0.1', 3000); $c = $true; $tc.Close() } catch {}; if (-not $c) { exit 0 }; try { $r = Invoke-WebRequest -Uri 'http://127.0.0.1:3000/' -UseBasicParsing -TimeoutSec 2; if ($r.StatusCode -eq 200 -and ($r.Content -match 'savo_proto_settings_v1' -or $r.Content -match 'Media Studio Prototype')) { exit 10 } } catch {}; exit 20"
set "FE_RC=%ERRORLEVEL%"
if "%FE_RC%"=="10" (
    set "FRONTEND_STATUS=RUNNING"
    echo [OK] New SAVO frontend is already running on http://127.0.0.1:3000 ^(reusing^).
) else if "%FE_RC%"=="20" (
    echo [ERROR] Port 3000 is already occupied by another process ^(not savo-aistudio^).
    echo Please stop the process using port 3000 and run start.bat again.
    pause
    exit /b 1
) else (
    echo [INFO] Starting NEW savo-aistudio frontend on http://127.0.0.1:3000...
    start "SAVO Frontend - Port 3000" /D "%FRONTEND_DIR%" "%FRONTEND_DIR%\node_modules\.bin\vite.cmd" --host 127.0.0.1 --port 3000 --strictPort
)

:: 9. Wait until BOTH backend (8000) and new frontend (3000) are ready
echo.
echo [INFO] Waiting for backend ^(8000^) and frontend ^(3000^) to become ready...
powershell -NoProfile -Command "$deadline = (Get-Date).AddSeconds(45); $beOk = $false; $feOk = $false; while ((Get-Date) -lt $deadline) { if (-not $beOk) { try { $r = Invoke-WebRequest -Uri 'http://127.0.0.1:8000/health' -UseBasicParsing -TimeoutSec 2; if ($r.StatusCode -eq 200 -and $r.Content -match 'SAVO') { $beOk = $true; Write-Host '[OK] Backend ready:  http://127.0.0.1:8000' } } catch {} }; if (-not $feOk) { try { $r = Invoke-WebRequest -Uri 'http://127.0.0.1:3000/' -UseBasicParsing -TimeoutSec 2; if ($r.StatusCode -eq 200 -and ($r.Content -match 'savo_proto_settings_v1' -or $r.Content -match 'Media Studio Prototype')) { $feOk = $true; Write-Host '[OK] Frontend ready: http://127.0.0.1:3000' } } catch {} }; if ($beOk -and $feOk) { exit 0 }; Start-Sleep -Milliseconds 500 }; if (-not $beOk) { Write-Host '[ERROR] Backend did not become ready on port 8000 within 45s.' }; if (-not $feOk) { Write-Host '[ERROR] Frontend did not become ready on port 3000 within 45s.' }; exit 1"
if errorlevel 1 (
    echo.
    echo [ERROR] SAVO failed to start completely. Check the backend/frontend windows for details.
    pause
    exit /b 1
)

:: 10. Open http://127.0.0.1:3000 in Google Chrome
set "CHROME_EXE="
if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" set "CHROME_EXE=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
if not defined CHROME_EXE if exist "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" set "CHROME_EXE=%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"
if not defined CHROME_EXE if exist "%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe" set "CHROME_EXE=%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe"
if not defined CHROME_EXE (
    for /f "delims=" %%C in ('where chrome 2^>nul') do if not defined CHROME_EXE set "CHROME_EXE=%%C"
)

echo.
if defined CHROME_EXE (
    echo [OK] Opening http://127.0.0.1:3000 in Google Chrome...
    start "" "%CHROME_EXE%" "http://127.0.0.1:3000"
) else (
    echo [WARN] Google Chrome not found; opening http://127.0.0.1:3000 in default browser...
    start "" "http://127.0.0.1:3000"
)

echo.
echo ====================================================================
echo [OK] SAVO is running!
echo      New UI:  http://127.0.0.1:3000
echo      Backend: http://127.0.0.1:8000
echo      Keep the Backend and Frontend windows open while using SAVO.
echo ====================================================================
echo.
timeout /t 3 /nobreak >nul
exit /b 0
