@echo off
setlocal enabledelayedexpansion
title Stop SAVO

cd /d "%~dp0"

set "PY_EXE="
if exist ".venv\Scripts\python.exe" (
    set "PY_EXE=.venv\Scripts\python.exe"
) else (
    set "PY_EXE=python"
)

"%PY_EXE%" stop.py
if errorlevel 1 (
    pause
)
