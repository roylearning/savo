"""
SAVO — Universal Media Downloader
Server Launcher and Health Supervisor
Starts the FastAPI backend, waits for health readiness, and opens the browser.
"""
import os
import sys
import time
import socket
import threading
import webbrowser
import urllib.request
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(PROJECT_ROOT))

PID_FILE = PROJECT_ROOT / ".server.pid"
PORT = 8000
HOST = "127.0.0.1"
URL = f"http://{HOST}:{PORT}"


def is_port_in_use(port: int, host: str = "127.0.0.1") -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.settimeout(0.5)
        try:
            s.connect((host, port))
            return True
        except (socket.timeout, ConnectionRefusedError, OSError):
            return False


def wait_for_server_and_open_browser():
    """Polls the server until ready, then opens the browser."""
    max_wait = 25  # seconds
    start_time = time.time()

    while time.time() - start_time < max_wait:
        try:
            req = urllib.request.Request(f"{URL}/health")
            with urllib.request.urlopen(req, timeout=1.5) as resp:
                if resp.status == 200:
                    print(f"\n[OK] Server is ready and healthy at {URL}!")
                    print(f"[OK] Opening {URL} in your default browser...\n", flush=True)
                    try:
                        webbrowser.open(URL)
                    except Exception as e:
                        print(f"[WARN] Could not automatically open browser: {e}")
                    return
        except Exception:
            pass
        time.sleep(0.4)

    print(f"\n[WARN] Server took longer than expected to report ready. Please navigate to {URL} manually.", flush=True)


def record_pid():
    try:
        PID_FILE.write_text(str(os.getpid()), encoding="utf-8")
    except Exception as e:
        print(f"[WARN] Could not write PID file: {e}")


def cleanup_pid():
    try:
        if PID_FILE.exists():
            PID_FILE.unlink()
    except Exception:
        pass


def main():
    print("=" * 65)
    print("           SAVO — Universal Media Downloader")
    print("                 Save what you love.")
    print("=" * 65)
    print(f"Working Directory: {PROJECT_ROOT}")
    print(f"Python Executable: {sys.executable} ({sys.version.split()[0]})")
    print(f"Target URL:        {URL}")
    print("=" * 65)

    # Check if port is already in use
    if is_port_in_use(PORT, HOST):
        print(f"\n[INFO] Port {PORT} is already in use.")
        print("Checking if an existing SAVO instance is responding...")
        try:
            req = urllib.request.Request(f"{URL}/health")
            with urllib.request.urlopen(req, timeout=2.0) as resp:
                if resp.status == 200:
                    print(f"[OK] An existing instance is already running and healthy at {URL}!")
                    print(f"[OK] Opening browser at {URL}...")
                    webbrowser.open(URL)
                    return
        except Exception:
            print(f"[ERROR] Port {PORT} is occupied by another process.")
            print("Please run stop.bat or terminate the process on port 8000 before continuing.")
            input("\nPress Enter to exit...")
            sys.exit(1)

    record_pid()

    # Launch browser waiter in a background daemon thread
    waiter_thread = threading.Thread(target=wait_for_server_and_open_browser, daemon=True)
    waiter_thread.start()

    print(f"\nStarting Uvicorn server on {URL}...")
    print("Press Ctrl+C to stop the server at any time.\n", flush=True)

    try:
        import uvicorn
        from backend.app.main import app

        uvicorn.run(
            app,
            host=HOST,
            port=PORT,
            log_level="info",
            access_log=False
        )
    except KeyboardInterrupt:
        print("\nServer stopped by user.")
    except Exception as e:
        print(f"\n[FATAL ERROR] Server encountered an unexpected error:\n{e}", flush=True)
        input("\nPress Enter to exit...")
    finally:
        cleanup_pid()


if __name__ == "__main__":
    main()
