"""
SAVO - Universal Media Downloader
Server Launcher and Health Supervisor
Starts the FastAPI backend, waits for health readiness, and opens the browser.
"""
import json
import os
import sys
import time
import socket
import threading
import traceback
import webbrowser
import urllib.request
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(PROJECT_ROOT))

PID_FILE = PROJECT_ROOT / ".server.pid"
STOP_SIGNAL_FILE = PROJECT_ROOT / ".server.stop"
INTENTIONAL_EXIT_FILE = PROJECT_ROOT / ".server.intentional_exit"
PORT = 8000
HOST = "127.0.0.1"
URL = f"http://{HOST}:{PORT}"


def safe_pause(prompt: str = "\nPress Enter to exit...") -> None:
    """Pause for user acknowledgment without raising EOFError in headless runs."""
    try:
        input(prompt)
    except (EOFError, KeyboardInterrupt):
        pass


def is_port_in_use(port: int, host: str = "127.0.0.1") -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.settimeout(0.5)
        try:
            s.connect((host, port))
            return True
        except (socket.timeout, ConnectionRefusedError, OSError):
            return False


def check_server_health(timeout: float = 1.5) -> bool:
    """Checks if SAVO is responding on either /health or /api/health."""
    for endpoint in ("/health", "/api/health"):
        try:
            req = urllib.request.Request(f"{URL}{endpoint}", headers={"User-Agent": "SAVO-Supervisor"})
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                if resp.status == 200:
                    return True
        except Exception:
            pass
    return False


def wait_for_server_and_open_browser(stop_event: threading.Event) -> None:
    """Polls the server until ready, then opens the browser."""
    max_wait = 30  # seconds
    start_time = time.time()

    while not stop_event.is_set() and (time.time() - start_time < max_wait):
        if check_server_health(timeout=1.0):
            print(f"\n[OK] Server is ready and healthy at {URL}!")
            print(f"[OK] Opening {URL} in your default browser...\n", flush=True)
            try:
                webbrowser.open(URL)
            except Exception as e:
                print(f"[WARN] Could not automatically open browser: {e}")
            return
        stop_event.wait(0.5)

    if not stop_event.is_set():
        print(
            f"\n[WARN] Server took longer than expected to report ready. Please navigate to {URL} manually.",
            flush=True,
        )


def record_pid() -> None:
    try:
        payload = {
            "pid": os.getpid(),
            "project_root": str(PROJECT_ROOT),
            "port": PORT,
            "started_at": time.time(),
        }
        PID_FILE.write_text(json.dumps(payload), encoding="utf-8")
    except Exception as e:
        print(f"[WARN] Could not write PID file: {e}")


def cleanup_state_files() -> None:
    for path in (PID_FILE, STOP_SIGNAL_FILE, INTENTIONAL_EXIT_FILE):
        try:
            path.unlink(missing_ok=True)
        except Exception:
            pass


def _signal_matches_current_process() -> bool:
    """Return True if STOP_SIGNAL_FILE targets this process or all SAVO instances."""
    try:
        raw = STOP_SIGNAL_FILE.read_text(encoding="utf-8").strip()
    except Exception:
        return False

    if not raw or raw.upper() == "ALL":
        return True

    try:
        data = json.loads(raw)
        if isinstance(data, dict) and "pid" in data:
            target_pid = int(data["pid"])
            return target_pid == os.getpid()
    except Exception:
        pass

    try:
        return int(raw) == os.getpid()
    except Exception:
        return True


def _watch_stop_signal(server, watcher_stop_event: threading.Event, shutdown_state: dict) -> None:
    """Poll for an intentional stop signal written by stop.py and trigger graceful Uvicorn exit."""
    while not watcher_stop_event.is_set():
        if STOP_SIGNAL_FILE.exists() and _signal_matches_current_process():
            shutdown_state["intentional"] = True
            shutdown_state["reason"] = "stop.bat"
            print("\n[INFO] Intentional shutdown signal received from stop.bat.", flush=True)
            print("[INFO] Stopping SAVO server and releasing port 8000...", flush=True)
            server.should_exit = True
            return
        watcher_stop_event.wait(0.2)


def main() -> None:
    print("=" * 65)
    print("           SAVO - Universal Media Downloader")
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
        if check_server_health(timeout=2.0):
            print(f"[OK] An existing SAVO instance is already running and healthy at {URL}!")
            print(f"[OK] Opening browser at {URL}...")
            try:
                webbrowser.open(URL)
            except Exception as e:
                print(f"[WARN] Could not open browser: {e}")
            print("\nYou can safely close this window.")
            time.sleep(3)
            return

        print(f"[ERROR] Port {PORT} is occupied by another process.")
        print("Please run stop.bat or terminate the process on port 8000 before continuing.")
        safe_pause()
        sys.exit(1)

    # Clear any stale shutdown signals before starting
    cleanup_state_files()
    record_pid()

    watcher_stop_event = threading.Event()
    shutdown_state = {"intentional": False, "reason": None}

    # Launch browser waiter in a background daemon thread
    waiter_thread = threading.Thread(
        target=wait_for_server_and_open_browser,
        args=(watcher_stop_event,),
        daemon=True,
    )
    waiter_thread.start()

    print(f"\nStarting Uvicorn server on {URL}...")
    print("Keep this window open while using SAVO.")
    print("Press Ctrl+C or run stop.bat to stop the server at any time.\n", flush=True)

    exit_code = 0
    server = None

    try:
        import uvicorn
        from backend.app.main import app

        config = uvicorn.Config(
            app,
            host=HOST,
            port=PORT,
            log_level="info",
            access_log=False,
            timeout_graceful_shutdown=3,
        )
        server = uvicorn.Server(config)

        watcher_thread = threading.Thread(
            target=_watch_stop_signal,
            args=(server, watcher_stop_event, shutdown_state),
            daemon=True,
        )
        watcher_thread.start()

        server.run()

        captured_signals = bool(getattr(server, "_captured_signals", []))
        if shutdown_state["intentional"] or captured_signals:
            print("\n" + "=" * 65)
            print("[OK] SAVO stopped successfully.")
            print("=" * 65, flush=True)
            exit_code = 0
        elif not getattr(server, "started", False):
            print("\n[FATAL ERROR] SAVO failed to complete server startup.", flush=True)
            safe_pause()
            exit_code = 1
        else:
            print("\n[WARN] SAVO server exited unexpectedly.", flush=True)
            safe_pause()
            exit_code = 1

    except KeyboardInterrupt:
        print("\n" + "=" * 65)
        print("[OK] SAVO stopped successfully.")
        print("=" * 65, flush=True)
        exit_code = 0

    except SystemExit as e:
        code = e.code if isinstance(e.code, int) else 1
        if shutdown_state["intentional"] or (server and getattr(server, "_captured_signals", [])):
            print("\n" + "=" * 65)
            print("[OK] SAVO stopped successfully.")
            print("=" * 65, flush=True)
            exit_code = 0
        else:
            exit_code = code if code != 0 else 1
            print(
                f"\n[FATAL ERROR] Server exited prematurely during startup/runtime (code {exit_code}).",
                flush=True,
            )
            print("Diagnostic checklist:")
            print("  1. Check if port 8000 is already bound or blocked.")
            print("  2. Check backend error logs printed above.")
            safe_pause()

    except Exception as e:
        print(f"\n[FATAL ERROR] Server encountered an unexpected error:\n{e}\n", flush=True)
        traceback.print_exc()
        safe_pause()
        exit_code = 1

    finally:
        watcher_stop_event.set()
        cleanup_state_files()

    if exit_code == 0:
        time.sleep(2.0)

    sys.exit(exit_code)


if __name__ == "__main__":
    main()
