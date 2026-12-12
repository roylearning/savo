"""
SAVO - Universal Media Downloader
Shutdown Supervisor
Gracefully stops only the SAVO server process and its child processes,
verifies port 8000 is released, and confirms the health endpoint is unreachable.
"""
import json
import os
import socket
import subprocess
import sys
import time
import urllib.request
from pathlib import Path
from typing import Dict, List, Optional, Set, Tuple

PROJECT_ROOT = Path(__file__).resolve().parent
PID_FILE = PROJECT_ROOT / ".server.pid"
STOP_SIGNAL_FILE = PROJECT_ROOT / ".server.stop"
INTENTIONAL_EXIT_FILE = PROJECT_ROOT / ".server.intentional_exit"

HOST = "127.0.0.1"
PORT = 8000
URL = f"http://{HOST}:{PORT}"


def is_port_connectable(port: int = PORT, host: str = HOST) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.settimeout(0.5)
        try:
            s.connect((host, port))
            return True
        except (socket.timeout, ConnectionRefusedError, OSError):
            return False


def get_listening_pids_on_port(port: int = PORT) -> List[int]:
    """Return PIDs currently LISTENING specifically on local port `port`."""
    pids: List[int] = []
    try:
        netstat = subprocess.run(["netstat", "-aon"], capture_output=True, text=True, timeout=5)
        suffix = f":{port}"
        for line in netstat.stdout.splitlines():
            parts = line.strip().split()
            if len(parts) >= 5:
                proto, local_addr, _foreign, state, pid_str = parts[:5]
                if proto.upper().startswith("TCP") and state.upper() == "LISTENING" and local_addr.endswith(suffix):
                    try:
                        pid = int(pid_str)
                        if pid > 0 and pid not in pids:
                            pids.append(pid)
                    except ValueError:
                        pass
    except Exception:
        pass
    return pids


def is_health_reachable(timeout: float = 0.8) -> bool:
    """Check whether SAVO health endpoint responds on localhost:8000."""
    for endpoint in ("/health", "/api/health"):
        try:
            req = urllib.request.Request(f"{URL}{endpoint}", headers={"User-Agent": "SAVO-Stop"})
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                if resp.status == 200:
                    return True
        except Exception:
            pass
    return False


def is_savo_health_responding(timeout: float = 1.0) -> bool:
    """Confirm port 8000 is specifically serving SAVO's health response."""
    try:
        req = urllib.request.Request(f"{URL}/health", headers={"User-Agent": "SAVO-Stop"})
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            if resp.status == 200:
                body = json.loads(resp.read().decode("utf-8", errors="ignore"))
                return body.get("app") == "SAVO"
    except Exception:
        pass
    return False


def get_process_info(pid: int) -> Optional[Dict[str, Optional[str]]]:
    """Inspect process name, parent PID, and command line via PowerShell CIM (Win10/11 safe)."""
    ps_script = (
        f"$p = Get-CimInstance Win32_Process -Filter 'ProcessId = {pid}' -ErrorAction SilentlyContinue; "
        "if ($p) { $p | Select-Object ProcessId,ParentProcessId,Name,CommandLine | ConvertTo-Json -Compress }"
    )
    try:
        res = subprocess.run(
            ["powershell", "-NoProfile", "-Command", ps_script],
            capture_output=True,
            text=True,
            timeout=5,
        )
        out = res.stdout.strip()
        if out:
            data = json.loads(out)
            if isinstance(data, dict):
                return {
                    "name": (data.get("Name") or "").lower(),
                    "cmdline": (data.get("CommandLine") or "").lower(),
                    "parent_pid": str(data.get("ParentProcessId") or ""),
                }
    except Exception:
        pass

    # Lightweight fallback using tasklist
    try:
        res = subprocess.run(
            ["tasklist", "/FI", f"PID eq {pid}", "/FO", "CSV", "/NH"],
            capture_output=True,
            text=True,
            timeout=5,
        )
        for line in res.stdout.splitlines():
            if f'"{pid}"' in line:
                cols = [c.strip('"') for c in line.split('","')]
                if cols:
                    return {"name": cols[0].lower(), "cmdline": "", "parent_pid": ""}
    except Exception:
        pass

    return None


def is_pid_running(pid: int) -> bool:
    try:
        res = subprocess.run(
            ["tasklist", "/FI", f"PID eq {pid}", "/FO", "CSV", "/NH"],
            capture_output=True,
            text=True,
            timeout=5,
        )
        return f'"{pid}"' in res.stdout
    except Exception:
        return False


def is_verified_savo_process(pid: int, on_port_8000: bool = False) -> Tuple[bool, str]:
    """
    Verify that `pid` is genuinely a SAVO server process and NOT an unrelated app or reused PID.
    """
    info = get_process_info(pid)
    if not info:
        return False, "process not running"

    name = info.get("name") or ""
    cmdline = info.get("cmdline") or ""

    if "python" not in name:
        return False, f"non-python process ({name})"

    if cmdline:
        is_savo_cmd = (
            "run.py" in cmdline
            or "backend.app.main" in cmdline
            or ("uvicorn" in cmdline and ("8000" in cmdline or "backend" in cmdline))
        )
        if is_savo_cmd:
            return True, f"verified SAVO command ({name})"
        return False, f"unrelated Python process ({cmdline[:80]})"

    # Command line unavailable: allow only if it holds port 8000 AND /health confirms app == SAVO
    if on_port_8000 and is_savo_health_responding():
        return True, "verified via SAVO health endpoint on port 8000"

    return False, "could not verify SAVO identity"


def get_descendant_pids(root_pid: int) -> Set[int]:
    """Snapshot all descendant PIDs of `root_pid` using Win32_Process."""
    ps_script = (
        "$procs = Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId; "
        "$procs | ConvertTo-Json -Compress"
    )
    descendants: Set[int] = set()
    try:
        res = subprocess.run(
            ["powershell", "-NoProfile", "-Command", ps_script],
            capture_output=True,
            text=True,
            timeout=6,
        )
        out = res.stdout.strip()
        if not out:
            return descendants
        rows = json.loads(out)
        if isinstance(rows, dict):
            rows = [rows]
        children_map: Dict[int, List[int]] = {}
        for row in rows:
            try:
                p = int(row["ProcessId"])
                pp = int(row["ParentProcessId"])
                children_map.setdefault(pp, []).append(p)
            except Exception:
                continue

        stack = [root_pid]
        while stack:
            cur = stack.pop()
            for child in children_map.get(cur, []):
                if child not in descendants and child != os.getpid():
                    descendants.add(child)
                    stack.append(child)
    except Exception:
        pass
    return descendants


def read_recorded_pid() -> Optional[int]:
    if not PID_FILE.exists():
        return None
    try:
        raw = PID_FILE.read_text(encoding="utf-8").strip()
        if not raw:
            return None
        try:
            data = json.loads(raw)
            if isinstance(data, dict) and "pid" in data:
                return int(data["pid"])
        except json.JSONDecodeError:
            pass
        return int(raw)
    except Exception as e:
        print(f"[WARN] Could not parse .server.pid: {e}")
        return None


def wait_for_exit_and_port_release(pids: List[int], timeout: float = 6.0) -> bool:
    deadline = time.time() + timeout
    while time.time() < deadline:
        any_alive = any(is_pid_running(pid) for pid in pids)
        listening = get_listening_pids_on_port(PORT)
        if not any_alive and not listening:
            return True
        time.sleep(0.2)
    return False


def stop_savo() -> int:
    print("=" * 65)
    print("                   SAVO -- Shutdown Supervisor")
    print("=" * 65)
    print()

    target_pids: List[int] = []
    recorded_pid = read_recorded_pid()
    listening_pids = get_listening_pids_on_port(PORT)

    # 1. Validate PID from .server.pid
    if recorded_pid is not None:
        on_port = recorded_pid in listening_pids
        verified, reason = is_verified_savo_process(recorded_pid, on_port_8000=on_port)
        if verified:
            print(f"[INFO] Found SAVO server PID {recorded_pid} ({reason}).")
            target_pids.append(recorded_pid)
        else:
            print(f"[INFO] Ignoring recorded PID {recorded_pid}: {reason}.")

    # 2. Check port 8000 listeners in case SAVO was started manually without .server.pid
    for lpid in listening_pids:
        if lpid in target_pids:
            continue
        verified, reason = is_verified_savo_process(lpid, on_port_8000=True)
        if verified:
            print(f"[INFO] Found SAVO server on port {PORT} [PID {lpid}] ({reason}).")
            target_pids.append(lpid)
        else:
            print(f"[WARN] Port {PORT} is held by PID {lpid}, which is NOT SAVO ({reason}). Skipping.")

    if not target_pids:
        # Clean up stale PID/signal files if no SAVO process is running
        for p in (PID_FILE, STOP_SIGNAL_FILE, INTENTIONAL_EXIT_FILE):
            try:
                p.unlink(missing_ok=True)
            except Exception:
                pass

        if not listening_pids and not is_health_reachable(timeout=0.5):
            print(f"[INFO] No running SAVO server instance detected.")
            print(f"[OK] Port {PORT} is free and health endpoint is unreachable.")
            print()
            return 0

        print(f"[WARN] Port {PORT} is still occupied by a non-SAVO process.")
        return 1

    # Snapshot child processes of verified SAVO PID(s) so any orphaned children (e.g., ffmpeg) can be cleaned up
    tracked_children: Set[int] = set()
    for pid in target_pids:
        tracked_children.update(get_descendant_pids(pid))

    # 3. Request graceful shutdown via .server.stop signal file first
    primary_pid = target_pids[0]
    try:
        signal_payload = {"pid": primary_pid, "requested_at": time.time()}
        STOP_SIGNAL_FILE.write_text(json.dumps(signal_payload), encoding="utf-8")
        print(f"[INFO] Sent graceful shutdown signal to SAVO [PID {primary_pid}]...")
    except Exception as e:
        print(f"[WARN] Could not write shutdown signal file: {e}")

    graceful_ok = wait_for_exit_and_port_release(target_pids, timeout=6.0)

    if graceful_ok:
        print("[OK] SAVO server shut down gracefully (exit code 0).")
    else:
        print("[WARN] Graceful shutdown timed out; terminating remaining SAVO process tree...")
        try:
            INTENTIONAL_EXIT_FILE.write_text(str(primary_pid), encoding="utf-8")
        except Exception:
            pass
        for pid in target_pids:
            if is_pid_running(pid):
                subprocess.run(["taskkill", "/T", "/F", "/PID", str(pid)], capture_output=True)
        wait_for_exit_and_port_release(target_pids, timeout=3.0)

    # 4. Clean up any orphaned child processes that belonged exclusively to SAVO
    for cpid in tracked_children:
        if is_pid_running(cpid):
            cinfo = get_process_info(cpid)
            cname = (cinfo or {}).get("name", "child")
            print(f"[INFO] Cleaning up orphaned SAVO child process [{cname}, PID {cpid}]...")
            subprocess.run(["taskkill", "/T", "/F", "/PID", str(cpid)], capture_output=True)

    # Clean up PID & stop-signal files now that target process has exited
    for p in (PID_FILE, STOP_SIGNAL_FILE):
        try:
            p.unlink(missing_ok=True)
        except Exception:
            pass

    # 5. Verify port 8000 release and health endpoint unreachability
    verify_deadline = time.time() + 2.5
    port_listening = True
    health_up = True
    while time.time() < verify_deadline:
        port_listening = bool(get_listening_pids_on_port(PORT)) or is_port_connectable(PORT, HOST)
        health_up = is_health_reachable(timeout=0.5)
        if not port_listening and not health_up:
            break
        time.sleep(0.25)

    print()
    if not port_listening and not health_up:
        print(f"[OK] Port {PORT} is released.")
        print(f"[OK] Health endpoint ({URL}/health) is unreachable.")
        print()
        print("=" * 65)
        print("[OK] SAVO stopped successfully.")
        print("Note: Open browser tabs may stay open; SAVO is now offline.")
        print("=" * 65)
        print()
        return 0

    print(f"[ERROR] Verification failed after stop attempt:")
    if port_listening:
        print(f"  - Port {PORT} is still active/listening.")
    if health_up:
        print(f"  - Health endpoint ({URL}/health) is still responding.")
    print()
    return 1


if __name__ == "__main__":
    sys.exit(stop_savo())
