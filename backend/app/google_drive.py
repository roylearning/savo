"""
SAVO — Google Drive Integration Service
Handles OAuth 2.0 PKCE flow, encrypted Windows DPAPI credential storage,
automatic token refresh, folder browsing/creation, duplicate checking,
and resumable chunked uploads via official Google API client libraries.
"""
import os
import sys
import json
import time
import base64
import hashlib
import secrets
import logging
import asyncio
import mimetypes
import threading
from collections import deque
from pathlib import Path
from typing import Dict, Any, List, Optional, Tuple
from urllib.parse import urlencode

import httpx
from google.oauth2.credentials import Credentials
from google.auth.transport.requests import Request as GoogleAuthRequest
from google.auth.exceptions import RefreshError
from googleapiclient.discovery import build
from googleapiclient.errors import HttpError
from googleapiclient.http import MediaFileUpload

from .config import BASE_DIR, settings_manager
from .database import DownloadRepository, GoogleDriveRepository

logger = logging.getLogger("savo.google_drive")

# Minimum Google Drive permissions needed:
# - drive.file: upload/manage only files created/opened by SAVO and create destination folders
# - drive.metadata.readonly: browse existing Google Drive folders/hierarchy without full Drive file-content access
GOOGLE_DRIVE_SCOPES = [
    "https://www.googleapis.com/auth/drive.file",
    "https://www.googleapis.com/auth/drive.metadata.readonly",
]

GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
GOOGLE_REVOKE_URL = "https://oauth2.googleapis.com/revoke"

LOCAL_APPDATA_DIR = Path(os.environ.get("LOCALAPPDATA") or (BASE_DIR / ".local_savo")) / "SAVO"
LOCAL_CLIENT_DPAPI_FILE = LOCAL_APPDATA_DIR / "google_oauth_client.dpapi"
LOCAL_CLIENT_JSON_CANDIDATES = [
    LOCAL_APPDATA_DIR / "google_client_secret.json",
    BASE_DIR / "google_client_secret.json",
]

GDRIVE_CHUNK_ALIGN_BYTES = 256 * 1024  # 256 KiB required Google Drive resumable chunk alignment
MIN_UPLOAD_CHUNK_MB = 1
MAX_UPLOAD_CHUNK_MB = 64
UPLOAD_CHUNK_SIZE = 16 * 1024 * 1024  # Default 16 MB chunk when explicit config isn't adaptive
UPLOAD_STREAM_SLICE_BYTES = 1024 * 1024  # 1 MiB slices (4x 256 KiB granule) for lower CPU/syscall overhead
SLOW_SPEED_THRESHOLD_BPS = 1.0 * 1024 * 1024  # < 1.0 MB/s classified as slow-but-active
STALL_INACTIVITY_SEC = 20.0  # 0 bytes advancing during active socket send for >=20s -> stalled
STALL_ABORT_SEC = 60.0  # 0 bytes advancing during active socket send for >=60s -> close socket & auto-resume from Drive offset
VIDEO_FILE_EXTENSIONS = {".mp4", ".mkv", ".webm", ".mov", ".avi", ".m4v", ".ts", ".flv", ".3gp"}


def is_video_media(mime_type: Optional[str], filename: str) -> bool:
    mt = (mime_type or "").lower()
    if mt.startswith("video/"):
        return True
    return Path(filename or "").suffix.lower() in VIDEO_FILE_EXTENSIONS


def resolve_upload_chunk_size(file_size: int, requested_chunk_mb: Optional[int] = None) -> int:
    """
    Returns an optimal 256 KiB-aligned resumable upload chunk size in bytes.
    Precedence:
      1. Explicit per-request `requested_chunk_mb` (1..64 MB)
      2. Environment override `SAVO_GDRIVE_CHUNK_SIZE_MB` (1..64 MB)
      3. Adaptive sizing based on file size (4 MB -> 8 MB -> 16 MB -> 32 MB)
    """
    mb_val: Optional[int] = None
    if requested_chunk_mb is not None:
        try:
            mb_val = int(requested_chunk_mb)
        except (TypeError, ValueError):
            mb_val = None
    if mb_val is None:
        env_raw = (os.environ.get("SAVO_GDRIVE_CHUNK_SIZE_MB") or "").strip()
        if env_raw:
            try:
                mb_val = int(env_raw)
            except (TypeError, ValueError):
                mb_val = None

    if mb_val is not None and mb_val > 0:
        clamped = max(MIN_UPLOAD_CHUNK_MB, min(MAX_UPLOAD_CHUNK_MB, mb_val))
        raw_bytes = clamped * 1024 * 1024
    else:
        if file_size <= 8 * 1024 * 1024:
            raw_bytes = 4 * 1024 * 1024
        elif file_size <= 32 * 1024 * 1024:
            raw_bytes = 8 * 1024 * 1024
        elif file_size <= 256 * 1024 * 1024:
            raw_bytes = 16 * 1024 * 1024
        else:
            raw_bytes = 32 * 1024 * 1024

    # Enforce strict 256 KiB multiple
    aligned = max(GDRIVE_CHUNK_ALIGN_BYTES, (raw_bytes // GDRIVE_CHUNK_ALIGN_BYTES) * GDRIVE_CHUNK_ALIGN_BYTES)
    return aligned


def adapt_chunk_size_for_speed(measured_bps: float) -> int:
    """
    Adapts subsequent chunk size during Auto uploads to minimize HTTP 308 round-trip stops
    while preserving 256 KiB alignment:
      - < 0.5 MB/s  -> 8 MB
      - 0.5–2 MB/s  -> 16 MB
      - 2–8 MB/s    -> 32 MB
      - > 8 MB/s    -> 64 MB
    """
    if measured_bps <= 0:
        return 16 * 1024 * 1024
    mbps = measured_bps / (1024 * 1024)
    if mbps < 0.5:
        raw = 8 * 1024 * 1024
    elif mbps < 2.0:
        raw = 16 * 1024 * 1024
    elif mbps < 8.0:
        raw = 32 * 1024 * 1024
    else:
        raw = 64 * 1024 * 1024
    return max(GDRIVE_CHUNK_ALIGN_BYTES, (raw // GDRIVE_CHUNK_ALIGN_BYTES) * GDRIVE_CHUNK_ALIGN_BYTES)


def format_upload_speed(bps: float) -> str:
    if bps <= 0:
        return "0.00 MB/s"
    mbps = bps / (1024 * 1024)
    if mbps >= 0.1:
        return f"{mbps:.2f} MB/s"
    kbps = bps / 1024
    return f"{kbps:.0f} KB/s"


def format_eta(seconds: Optional[float]) -> str:
    if seconds is None or seconds < 0:
        return "--:--"
    total_sec = int(round(seconds))
    h, rem = divmod(total_sec, 3600)
    m, s = divmod(rem, 60)
    if h > 0:
        return f"{h}:{m:02d}:{s:02d}"
    return f"{m:02d}:{s:02d}"


class GoogleDriveAuthError(Exception):
    """Raised when Google Drive authentication is missing, expired, or revoked."""


class GoogleDriveConfigError(Exception):
    """Raised when Google OAuth client credentials are not configured."""


def _dpapi_protect(plaintext: bytes) -> str:
    """Encrypts bytes using Windows DPAPI (bound to current Windows user), with Fernet fallback on non-Windows."""
    if sys.platform == "win32":
        import ctypes
        from ctypes import wintypes

        class DATA_BLOB(ctypes.Structure):
            _fields_ = [("cbData", wintypes.DWORD), ("pbData", ctypes.POINTER(ctypes.c_byte))]

        crypt32 = ctypes.WinDLL("crypt32", use_last_error=True)
        kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        buf = (ctypes.c_byte * len(plaintext)).from_buffer_copy(plaintext)
        in_blob = DATA_BLOB(len(plaintext), buf)
        out_blob = DATA_BLOB()
        CRYPTPROTECT_UI_FORBIDDEN = 0x1
        ok = crypt32.CryptProtectData(
            ctypes.byref(in_blob), "SAVO Google Drive", None, None, None, CRYPTPROTECT_UI_FORBIDDEN, ctypes.byref(out_blob)
        )
        if not ok:
            raise RuntimeError(f"CryptProtectData failed with error {ctypes.get_last_error()}")
        try:
            encrypted = ctypes.string_at(out_blob.pbData, out_blob.cbData)
            return "dpapi:" + base64.b64encode(encrypted).decode("ascii")
        finally:
            kernel32.LocalFree(out_blob.pbData)

    # Non-Windows fallback using cryptography Fernet
    from cryptography.fernet import Fernet
    LOCAL_APPDATA_DIR.mkdir(parents=True, exist_ok=True)
    key_file = LOCAL_APPDATA_DIR / ".savo_key"
    if key_file.exists():
        key = key_file.read_bytes()
    else:
        key = Fernet.generate_key()
        key_file.write_bytes(key)
        os.chmod(key_file, 0o600)
    return "fernet:" + Fernet(key).encrypt(plaintext).decode("ascii")


def _dpapi_unprotect(encoded: str) -> bytes:
    """Decrypts DPAPI or Fernet encrypted payload."""
    if encoded.startswith("dpapi:"):
        if sys.platform != "win32":
            raise RuntimeError("DPAPI ciphertext cannot be decrypted on non-Windows host")
        import ctypes
        from ctypes import wintypes

        class DATA_BLOB(ctypes.Structure):
            _fields_ = [("cbData", wintypes.DWORD), ("pbData", ctypes.POINTER(ctypes.c_byte))]

        raw = base64.b64decode(encoded[6:])
        crypt32 = ctypes.WinDLL("crypt32", use_last_error=True)
        kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        buf = (ctypes.c_byte * len(raw)).from_buffer_copy(raw)
        in_blob = DATA_BLOB(len(raw), buf)
        out_blob = DATA_BLOB()
        CRYPTPROTECT_UI_FORBIDDEN = 0x1
        ok = crypt32.CryptUnprotectData(
            ctypes.byref(in_blob), None, None, None, None, CRYPTPROTECT_UI_FORBIDDEN, ctypes.byref(out_blob)
        )
        if not ok:
            raise RuntimeError(f"CryptUnprotectData failed with error {ctypes.get_last_error()}")
        try:
            return ctypes.string_at(out_blob.pbData, out_blob.cbData)
        finally:
            kernel32.LocalFree(out_blob.pbData)

    if encoded.startswith("fernet:"):
        from cryptography.fernet import Fernet
        key = (LOCAL_APPDATA_DIR / ".savo_key").read_bytes()
        return Fernet(key).decrypt(encoded[7:].encode("ascii"))

    raise ValueError("Unsupported encrypted token format.")


def _mask_client_id(cid: str) -> str:
    if not cid:
        return ""
    if len(cid) <= 16:
        return cid[:4] + "..."
    return f"{cid[:12]}...{cid[-12:]}"


def _escape_drive_query_literal(value: str) -> str:
    return value.replace("\\", "\\\\").replace("'", "\\'")


def _translate_google_error(exc: Exception) -> str:
    """Maps Google API, network, quota, permission, and rate-limit failures to clean user messages."""
    if isinstance(exc, HttpError):
        status = getattr(exc.resp, "status", None)
        reason = ""
        message = ""
        try:
            err_json = json.loads(exc.content.decode("utf-8", errors="replace"))
            err_obj = err_json.get("error", {})
            message = err_obj.get("message", "")
            errs = err_obj.get("errors", [])
            if errs:
                reason = errs[0].get("reason", "")
        except Exception:
            pass

        if status == 401 or reason in ("authError", "invalidCredentials"):
            return "Google Drive authorization expired or was revoked. Please reconnect Google Drive."
        if reason in ("storageQuotaExceeded", "quotaExceeded"):
            return "Insufficient Google Drive storage space to complete this upload."
        if status == 403 and reason in ("insufficientFilePermissions", "forbidden", "cannotAddParent", "insufficientPermissions"):
            return "Permission denied for the selected Google Drive folder. Check folder permissions or choose another folder."
        if status in (403, 429) and reason in ("userRateLimitExceeded", "rateLimitExceeded", "sharingRateLimitExceeded"):
            return "Google Drive API rate limit reached. Wait a few moments and click Retry."
        if status == 404:
            return "The selected Google Drive folder was not found. Refresh folders and select a valid destination."
        if message:
            return f"Google Drive error ({status}): {message}"
        return f"Google Drive request failed (HTTP {status})."

    if isinstance(exc, (RefreshError, GoogleDriveAuthError)):
        return "Google Drive session expired or was revoked. Please reconnect Google Drive."

    if isinstance(exc, (httpx.ConnectError, httpx.TimeoutException, ConnectionError, TimeoutError, OSError)):
        return "Network connection interrupted during upload. Your local file is intact — click Retry when online."

    msg = str(exc)
    if "reset" in msg.lower() or "timed out" in msg.lower() or "getaddrinfo" in msg.lower() or "ssl" in msg.lower():
        return "Network interruption during Google Drive transfer. Your local file is safe — click Retry to resume."
    return msg or "Google Drive upload failed unexpectedly."


def _parse_drive_range_header(range_val: Optional[str]) -> Optional[int]:
    """Parses Google Drive 'Range: bytes=0-<last>' header and returns next byte offset."""
    if not range_val:
        return None
    val = range_val.strip().lower()
    if "bytes=" not in val:
        return None
    part = val.split("bytes=", 1)[1].split(",")[0].strip()
    if "-" not in part:
        return None
    try:
        end_str = part.split("-", 1)[1].strip()
        return int(end_str) + 1
    except ValueError:
        return None


class _UploadProgressTracker:
    """Thread-safe byte-level progress, rolling speed, ETA, phase-aware stall detector & diagnostics."""

    WINDOW_SEC = 5.0

    def __init__(
        self,
        total_size: int,
        chunk_size_bytes: int,
        stall_inactivity_sec: float = STALL_INACTIVITY_SEC,
        stall_abort_sec: float = STALL_ABORT_SEC,
    ):
        self.total_size = max(0, int(total_size))
        self.chunk_size_bytes = int(chunk_size_bytes)
        self.stall_inactivity_sec = max(0.5, float(stall_inactivity_sec))
        self.stall_abort_sec = max(self.stall_inactivity_sec + 0.5, float(stall_abort_sec))
        self._lock = threading.Lock()
        now = time.monotonic()
        self.start_t = now
        self.last_byte_t = now
        self.bytes_uploaded = 0
        self.smoothed_bps = 0.0
        self.transfer_started = False
        self.awaiting_ack = False
        self.ack_wait_started_t = 0.0
        self.aborted_due_to_stall = False
        self.phase = "initializing"
        self.session_init_ms = 0.0
        self.disk_read_ms = 0.0
        self.bytes_disk_read = 0
        self.network_send_ms = 0.0
        self.api_ack_wait_ms = 0.0
        self.verify_ms = 0.0
        self.chunks_completed = 0
        self.resume_count = 0
        self._samples: deque = deque([(now, 0)])

    def mark_transfer_started(self, initial_offset: int = 0):
        with self._lock:
            now = time.monotonic()
            self.transfer_started = True
            self.awaiting_ack = False
            self.phase = "transferring"
            self.last_byte_t = now
            self.bytes_uploaded = max(0, int(initial_offset))
            self._samples = deque([(now, self.bytes_uploaded)])

    def record_disk_read(self, read_ms: float, nbytes: int):
        with self._lock:
            self.disk_read_ms += max(0.0, read_ms)
            self.bytes_disk_read += max(0, int(nbytes))

    def set_awaiting_ack(self, waiting: bool):
        with self._lock:
            now = time.monotonic()
            if waiting and not self.awaiting_ack:
                self.awaiting_ack = True
                self.ack_wait_started_t = now
                self.phase = "awaiting_drive_ack"
            elif not waiting and self.awaiting_ack:
                self.awaiting_ack = False
                self.last_byte_t = now
                self.phase = "transferring"

    def record_chunk_timing(self, send_ms: float, ack_ms: float, completed: bool = True):
        with self._lock:
            self.network_send_ms += max(0.0, send_ms)
            self.api_ack_wait_ms += max(0.0, ack_ms)
            if completed:
                self.chunks_completed += 1
            self.awaiting_ack = False
            self.last_byte_t = time.monotonic()

    def record_bytes(self, cumulative_bytes: int):
        with self._lock:
            now = time.monotonic()
            clamped = max(self.bytes_uploaded, min(self.total_size, int(cumulative_bytes)))
            if clamped > self.bytes_uploaded:
                self.bytes_uploaded = clamped
                self.last_byte_t = now
                self._samples.append((now, clamped))
                cutoff = now - self.WINDOW_SEC
                while len(self._samples) > 2 and self._samples[0][0] < cutoff:
                    self._samples.popleft()
                if len(self._samples) >= 2:
                    t0, b0 = self._samples[0]
                    dt = now - t0
                    if dt >= 0.2:
                        inst_bps = max(0.0, (clamped - b0) / dt)
                        self.smoothed_bps = (
                            inst_bps if self.smoothed_bps == 0.0 else (0.55 * self.smoothed_bps + 0.45 * inst_bps)
                        )

    def reset_offset(self, confirmed_offset: int, resumed: bool = False):
        with self._lock:
            now = time.monotonic()
            self.bytes_uploaded = max(0, min(self.total_size, int(confirmed_offset)))
            self.last_byte_t = now
            self.awaiting_ack = False
            self.aborted_due_to_stall = False
            if resumed:
                self.resume_count += 1
                self.phase = "resuming"
            else:
                self.phase = "transferring"
            self._samples = deque([(now, self.bytes_uploaded)])

    def set_chunk_size(self, chunk_size_bytes: int):
        with self._lock:
            self.chunk_size_bytes = int(chunk_size_bytes)

    def is_awaiting_ack(self) -> bool:
        with self._lock:
            return self.awaiting_ack

    def check_inactivity(self) -> float:
        with self._lock:
            if not self.transfer_started or self.awaiting_ack:
                return 0.0
            return max(0.0, time.monotonic() - self.last_byte_t)

    def _compute_bottleneck_unlocked(self, eff_bps: float, inactivity: float) -> str:
        if self.resume_count >= 2 or (self.transfer_started and not self.awaiting_ack and inactivity >= self.stall_inactivity_sec):
            return "Network Interruption / Retries"
        disk_mbps = (
            (self.bytes_disk_read / (1024 * 1024)) / max(0.001, self.disk_read_ms / 1000.0)
            if self.disk_read_ms > 10.0 and self.bytes_disk_read > 0
            else 999.0
        )
        if disk_mbps < 20.0 and self.disk_read_ms > 500.0:
            return "Disk / Storage I/O"
        if self.api_ack_wait_ms > max(4000.0, self.network_send_ms * 0.6):
            return "Google Drive API Commit Latency"
        if 0 < eff_bps < 2.0 * 1024 * 1024:
            return "ISP / WAN Uplink Bandwidth or Latency"
        return "Optimal / Wire-Speed"

    def diagnostics_dict(self) -> Dict[str, Any]:
        with self._lock:
            now = time.monotonic()
            elapsed_ms = max(1.0, (now - self.start_t) * 1000.0)
            inactivity = max(0.0, now - self.last_byte_t) if (self.transfer_started and not self.awaiting_ack) else 0.0
            eff_bps = self.smoothed_bps if self.smoothed_bps > 0 else (self.bytes_uploaded / (elapsed_ms / 1000.0) if self.bytes_uploaded > 0 else 0.0)
            disk_mbps = (
                round((self.bytes_disk_read / (1024 * 1024)) / max(0.001, self.disk_read_ms / 1000.0), 1)
                if self.disk_read_ms > 0 and self.bytes_disk_read > 0
                else 0.0
            )
            wire_sec = max(0.001, (self.network_send_ms / 1000.0) if self.network_send_ms > 0 else (elapsed_ms / 1000.0))
            live_ack_ms = self.api_ack_wait_ms + (max(0.0, (now - self.ack_wait_started_t) * 1000.0) if self.awaiting_ack else 0.0)
            return {
                "transport": "httpx_stream",
                "phase": self.phase,
                "session_init_ms": round(self.session_init_ms, 1),
                "disk_read_ms": round(self.disk_read_ms, 1),
                "disk_read_mbps": disk_mbps,
                "network_send_ms": round(self.network_send_ms, 1),
                "wire_mbps": round((self.bytes_uploaded / (1024 * 1024)) / wire_sec, 2) if self.bytes_uploaded > 0 else 0.0,
                "api_ack_wait_ms": round(live_ack_ms, 1),
                "verify_ms": round(self.verify_ms, 1),
                "chunks_completed": self.chunks_completed,
                "resume_count": self.resume_count,
                "bottleneck": self._compute_bottleneck_unlocked(eff_bps, inactivity),
            }

    def snapshot(self) -> Dict[str, Any]:
        diag = self.diagnostics_dict()
        with self._lock:
            now = time.monotonic()
            uploaded = self.bytes_uploaded
            total = self.total_size
            elapsed = max(0.001, now - self.start_t)
            inactivity = max(0.0, now - self.last_byte_t) if (self.transfer_started and not self.awaiting_ack) else 0.0
            pct = round(min(99.9, (uploaded / total) * 100.0), 1) if total > 0 else 0.0
            rolling_bps = self.smoothed_bps if self.smoothed_bps > 0 else (uploaded / elapsed if uploaded > 0 else 0.0)

            if self.awaiting_ack:
                transfer_state = "active"
                stalled_sec = 0.0
                eff_bps = rolling_bps
                ack_sec = int(max(0.0, now - self.ack_wait_started_t))
                note = f"Confirming segment with Google Drive ({ack_sec}s)..." if ack_sec >= 2 else None
                remaining = max(0, total - uploaded)
                eta_sec = max(0, int(round(remaining / eff_bps))) if eff_bps > 0 else None
            elif self.transfer_started and inactivity >= self.stall_inactivity_sec:
                transfer_state = "stalled"
                stalled_sec = round(inactivity, 1)
                eff_bps = 0.0
                eta_sec = None
                note = f"Connection paused ({int(inactivity)}s inactive) — waiting for socket or auto-resuming..."
            else:
                stalled_sec = 0.0
                eff_bps = rolling_bps
                if self.transfer_started and elapsed >= 4.0 and 0 < eff_bps < SLOW_SPEED_THRESHOLD_BPS:
                    transfer_state = "slow"
                    note = f"Slow connection ({format_upload_speed(eff_bps)}) — upload is actively transferring"
                else:
                    transfer_state = "active"
                    note = None
                remaining = max(0, total - uploaded)
                eta_sec = max(0, int(round(remaining / eff_bps))) if eff_bps > 0 else None

            return {
                "uploaded_bytes": uploaded,
                "file_size": total,
                "progress_percent": pct,
                "speed_bps": round(eff_bps, 1),
                "speed_mbps": round(eff_bps / (1024 * 1024), 2),
                "speed_str": format_upload_speed(eff_bps),
                "eta_seconds": eta_sec,
                "eta_str": format_eta(eta_sec),
                "chunk_size_bytes": self.chunk_size_bytes,
                "transfer_state": transfer_state,
                "stalled_seconds": stalled_sec,
                "transfer_note": note,
                "diagnostics": diag,
            }


def _stream_file_slice(
    file_path: Path,
    offset: int,
    length: int,
    slice_bytes: int,
    tracker: _UploadProgressTracker,
    cancel_evt: threading.Event,
):
    """Yields 256 KiB file slices while measuring disk read latency, live bytes, and cancellation."""
    sent = 0
    with open(file_path, "rb") as fh:
        fh.seek(offset)
        while sent < length:
            if cancel_evt.is_set():
                raise InterruptedError("Upload cancelled by user")
            to_read = min(slice_bytes, length - sent)
            td0 = time.perf_counter()
            buf = fh.read(to_read)
            tracker.record_disk_read((time.perf_counter() - td0) * 1000.0, len(buf))
            if not buf:
                break
            yield buf
            sent += len(buf)
            tracker.record_bytes(offset + sent)
    # Mark transition from yielding body bytes to waiting for Google Drive's HTTP 308/200 ACK
    tracker.set_awaiting_ack(True)


class GoogleDriveService:
    def __init__(self):
        self._pending_oauth_states: Dict[str, Dict[str, Any]] = {}
        self._state_lock = threading.Lock()
        self._active_tasks: Dict[str, asyncio.Task] = {}
        self._cancel_flags: Dict[str, threading.Event] = {}
        self._upload_metrics: Dict[str, Dict[str, Any]] = {}
        self._quota_cache: Dict[str, Tuple[float, Dict[str, Optional[int]]]] = {}
        self._ensure_folder_cache: Dict[Tuple[str, str, str], Tuple[float, Dict[str, Any]]] = {}
        self._broadcast_fn = None

    def enrich_upload_record(self, rec: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
        if not rec:
            return rec
        enriched = dict(rec)
        metrics = self._upload_metrics.get(rec["id"])
        if metrics:
            enriched.update(metrics)
        else:
            enriched.setdefault("speed_bps", 0.0)
            enriched.setdefault("speed_mbps", 0.0)
            enriched.setdefault("speed_str", "")
            enriched.setdefault("eta_seconds", None)
            enriched.setdefault("eta_str", "--:--")
            enriched.setdefault("transfer_state", "active" if enriched.get("status") == "uploading" else None)
            enriched.setdefault("stalled_seconds", 0.0)
            enriched.setdefault("transfer_note", None)

        status = enriched.get("status")
        fname = enriched.get("filename") or ""
        mime_type = enriched.get("mime_type") or mimetypes.guess_type(fname)[0] or ""
        is_video = is_video_media(mime_type, fname)
        meta_verified = bool(enriched.get("metadata_verified"))
        proc_status = enriched.get("processing_status") or "not_applicable"
        if status == "completed" and is_video and proc_status == "not_applicable":
            proc_status = "processing"

        enriched["metadata_verified"] = meta_verified
        enriched["verified_size"] = int(enriched.get("verified_size") or enriched.get("file_size") or 0)
        enriched["mime_type"] = mime_type
        enriched["processing_status"] = proc_status
        enriched["is_video"] = is_video

        if status == "completed":
            if proc_status == "processing":
                enriched["processing_note"] = (
                    "Upload Completed. Google Drive may need additional time to process video playback."
                )
            elif proc_status == "ready":
                enriched["processing_note"] = "Upload Completed. Google Drive video playback is ready."
            elif meta_verified:
                enriched["processing_note"] = "Upload Completed and file metadata verified in Google Drive."
            else:
                enriched["processing_note"] = "Upload Completed. File is saved in Google Drive."
        else:
            enriched["processing_note"] = None
        return enriched

    def set_broadcaster(self, broadcast_fn):
        self._broadcast_fn = broadcast_fn

    async def _broadcast(self, event_type: str, data: Dict[str, Any]):
        if self._broadcast_fn:
            try:
                await self._broadcast_fn(event_type, data)
            except Exception as e:
                logger.debug(f"WebSocket broadcast skipped: {e}")

    # ------------------------------------------------------------------
    # OAuth Client Configuration (Zero Hardcoded Secrets)
    # ------------------------------------------------------------------
    def _parse_client_json_payload(self, data: Dict[str, Any]) -> Optional[Dict[str, Any]]:
        if "web" in data and isinstance(data["web"], dict):
            client_type = "web"
            block = data["web"]
        elif "installed" in data and isinstance(data["installed"], dict):
            client_type = "installed"
            block = data["installed"]
        else:
            client_type = data.get("client_type") or ("web" if data.get("redirect_uris") else "installed")
            block = data

        cid = (block.get("client_id") or "").strip()
        csec = (block.get("client_secret") or "").strip()
        if cid and csec:
            raw_redirects = block.get("redirect_uris") or []
            redirect_uris = [str(u).strip() for u in raw_redirects if str(u).strip()]
            return {
                "client_type": client_type,
                "client_id": cid,
                "client_secret": csec,
                "auth_uri": block.get("auth_uri") or GOOGLE_AUTH_URL,
                "token_uri": block.get("token_uri") or GOOGLE_TOKEN_URL,
                "redirect_uris": redirect_uris,
                "project_id": block.get("project_id"),
                "source": "client_json",
            }
        return None

    def get_oauth_client_config(self) -> Optional[Dict[str, Any]]:
        # 1. Environment variables
        env_id = (os.environ.get("SAVO_GOOGLE_CLIENT_ID") or os.environ.get("GOOGLE_CLIENT_ID") or "").strip()
        env_sec = (os.environ.get("SAVO_GOOGLE_CLIENT_SECRET") or os.environ.get("GOOGLE_CLIENT_SECRET") or "").strip()
        if env_id and env_sec:
            return {
                "client_type": "environment",
                "client_id": env_id,
                "client_secret": env_sec,
                "auth_uri": GOOGLE_AUTH_URL,
                "token_uri": GOOGLE_TOKEN_URL,
                "redirect_uris": [],
                "source": "environment",
            }

        # 2. Client secrets JSON file (explicit path or known local paths)
        candidates: List[Path] = []
        env_file = os.environ.get("SAVO_GOOGLE_CLIENT_SECRETS_FILE") or os.environ.get("GOOGLE_CLIENT_SECRETS_FILE")
        if env_file:
            candidates.append(Path(env_file))
        candidates.extend(LOCAL_CLIENT_JSON_CANDIDATES)
        for p in candidates:
            if p.is_file():
                try:
                    parsed = self._parse_client_json_payload(json.loads(p.read_text(encoding="utf-8")))
                    if parsed:
                        return parsed
                except Exception as e:
                    logger.warning(f"Failed to parse Google OAuth client file {p}: {e}")

        # 3. Encrypted local client credentials stored via SAVO setup
        if LOCAL_CLIENT_DPAPI_FILE.is_file():
            try:
                raw = _dpapi_unprotect(LOCAL_CLIENT_DPAPI_FILE.read_text(encoding="utf-8").strip())
                parsed = self._parse_client_json_payload(json.loads(raw.decode("utf-8")))
                if parsed:
                    parsed["source"] = "local_dpapi"
                    return parsed
            except Exception as e:
                logger.warning(f"Failed to load encrypted Google OAuth client config: {e}")

        return None

    def _validate_client_credentials(self, client_id: str, client_secret: str) -> None:
        cid = (client_id or "").strip()
        csec = (client_secret or "").strip()
        if not cid or not csec:
            raise GoogleDriveConfigError("Valid Google Client ID and Client Secret are required.")
        if any(ch.isspace() for ch in cid) or any(ch.isspace() for ch in csec):
            raise GoogleDriveConfigError("Google Client ID and Client Secret must not contain spaces or line breaks.")
        if len(cid) < 20 or not cid.endswith(".apps.googleusercontent.com"):
            raise GoogleDriveConfigError("Invalid Google Client ID format. Expected '<id>.apps.googleusercontent.com'.")
        if len(csec) < 8 or csec == cid:
            raise GoogleDriveConfigError("Invalid Google Client Secret format.")

    def save_oauth_client_config(
        self,
        client_id: Optional[str] = None,
        client_secret: Optional[str] = None,
        client_secret_json: Optional[str] = None,
        default_redirect_uri: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Stores Google OAuth client ID + secret securely encrypted with Windows DPAPI."""
        old_cfg = self.get_oauth_client_config()
        parsed: Optional[Dict[str, Any]] = None
        if client_secret_json and client_secret_json.strip():
            try:
                parsed = self._parse_client_json_payload(json.loads(client_secret_json.strip()))
            except Exception as e:
                raise GoogleDriveConfigError(f"Invalid Google OAuth client JSON: {e}")
        elif client_id and client_secret:
            redirects = [default_redirect_uri] if default_redirect_uri else ["http://127.0.0.1:8000/api/google-drive/oauth/callback"]
            parsed = {
                "client_type": "web",
                "client_id": client_id.strip(),
                "client_secret": client_secret.strip(),
                "auth_uri": GOOGLE_AUTH_URL,
                "token_uri": GOOGLE_TOKEN_URL,
                "redirect_uris": redirects,
            }

        if not parsed:
            raise GoogleDriveConfigError("Valid Google OAuth Client ID and Client Secret are required.")

        self._validate_client_credentials(parsed.get("client_id", ""), parsed.get("client_secret", ""))

        LOCAL_APPDATA_DIR.mkdir(parents=True, exist_ok=True)
        client_key = "web" if parsed.get("client_type") == "web" else "installed"
        stored_block = {
            "client_id": parsed["client_id"],
            "client_secret": parsed["client_secret"],
            "auth_uri": parsed.get("auth_uri") or GOOGLE_AUTH_URL,
            "token_uri": parsed.get("token_uri") or GOOGLE_TOKEN_URL,
        }
        if parsed.get("redirect_uris"):
            stored_block["redirect_uris"] = parsed["redirect_uris"]
        if parsed.get("project_id"):
            stored_block["project_id"] = parsed["project_id"]

        payload = json.dumps({client_key: stored_block}).encode("utf-8")
        protected = _dpapi_protect(payload)
        LOCAL_CLIENT_DPAPI_FILE.write_text(protected, encoding="utf-8")

        client_changed = bool(old_cfg and old_cfg.get("client_id") != parsed["client_id"])
        return {
            "configured": True,
            "client_type": client_key,
            "client_id_masked": _mask_client_id(parsed["client_id"]),
            "redirect_uris": stored_block.get("redirect_uris", []),
            "source": "local_dpapi",
            "client_changed": client_changed,
        }

    def resolve_redirect_uri(self, request_base_url: str) -> str:
        """
        Resolves the exact OAuth callback URI, preferring registered redirect_uris
        for Web OAuth clients (e.g. normalizing localhost -> 127.0.0.1 when registered).
        """
        base = request_base_url.rstrip("/")
        candidate = f"{base}/api/google-drive/oauth/callback"
        client_cfg = self.get_oauth_client_config()
        registered = (client_cfg or {}).get("redirect_uris") or []
        if candidate in registered:
            return candidate
        if base.startswith("http://localhost:"):
            loopback_candidate = "http://127.0.0.1:" + base[len("http://localhost:"):] + "/api/google-drive/oauth/callback"
            if loopback_candidate in registered or not registered:
                return loopback_candidate
        if registered:
            return registered[0]
        return candidate

    # ------------------------------------------------------------------
    # Account Connection Status & Credential Management
    # ------------------------------------------------------------------
    def _serialize_credentials(self, creds: Credentials) -> str:
        payload = {
            "token": creds.token,
            "refresh_token": creds.refresh_token,
            "token_uri": creds.token_uri or GOOGLE_TOKEN_URL,
            "scopes": list(creds.scopes or GOOGLE_DRIVE_SCOPES),
            "expiry": creds.expiry.isoformat() if creds.expiry else None,
        }
        return _dpapi_protect(json.dumps(payload).encode("utf-8"))

    def _deserialize_credentials(self, encrypted_tokens: str, client_cfg: Dict[str, str]) -> Credentials:
        from datetime import datetime, timezone
        raw = _dpapi_unprotect(encrypted_tokens)
        data = json.loads(raw.decode("utf-8"))
        expiry_dt = None
        if data.get("expiry"):
            try:
                dt = datetime.fromisoformat(data["expiry"])
                expiry_dt = dt.replace(tzinfo=None) if dt.tzinfo is not None else dt
            except Exception:
                expiry_dt = None
        return Credentials(
            token=data.get("token"),
            refresh_token=data.get("refresh_token"),
            token_uri=data.get("token_uri") or client_cfg.get("token_uri") or GOOGLE_TOKEN_URL,
            client_id=client_cfg["client_id"],
            client_secret=client_cfg["client_secret"],
            scopes=data.get("scopes") or GOOGLE_DRIVE_SCOPES,
            expiry=expiry_dt,
        )

    def _persist_refreshed_creds(self, user_id: str, creds: Credentials) -> None:
        GoogleDriveRepository.update_tokens(user_id, self._serialize_credentials(creds))

    def _get_valid_credentials(self, user_id: str) -> Credentials:
        acct = GoogleDriveRepository.get_account(user_id)
        if not acct:
            raise GoogleDriveAuthError("Google Drive is not connected for this account.")
        client_cfg = self.get_oauth_client_config()
        if not client_cfg:
            raise GoogleDriveConfigError("Google OAuth client credentials are not configured on the server.")

        creds = self._deserialize_credentials(acct["encrypted_tokens"], client_cfg)
        if creds.expired or not creds.token:
            if not creds.refresh_token:
                raise GoogleDriveAuthError("Google Drive access token expired and no refresh token is available. Please reconnect.")
            try:
                creds.refresh(GoogleAuthRequest())
                self._persist_refreshed_creds(user_id, creds)
            except Exception as e:
                logger.warning(f"Google OAuth refresh failed for user {user_id}: {type(e).__name__}")
                raise GoogleDriveAuthError("Google Drive authorization expired or was revoked. Please reconnect Google Drive.")
        return creds

    def _build_drive_client(self, user_id: str):
        creds = self._get_valid_credentials(user_id)
        return build("drive", "v3", credentials=creds, cache_discovery=False), creds

    def get_status(self, user_id: str) -> Dict[str, Any]:
        client_cfg = self.get_oauth_client_config()
        acct = GoogleDriveRepository.get_account(user_id)
        base_info = {
            "client_configured": bool(client_cfg),
            "client_type": client_cfg.get("client_type") if client_cfg else None,
            "client_id_masked": _mask_client_id(client_cfg["client_id"]) if client_cfg else None,
            "client_source": client_cfg.get("source") if client_cfg else None,
            "redirect_uris": client_cfg.get("redirect_uris", []) if client_cfg else [],
            "scopes": GOOGLE_DRIVE_SCOPES,
        }
        if not acct:
            return {
                **base_info,
                "connected": False,
                "google_email": None,
                "google_name": None,
                "last_folder_id": "root",
                "last_folder_name": "My Drive",
            }

        storage_quota: Optional[Dict[str, Optional[int]]] = None
        needs_reconnect = False
        cached_q = self._quota_cache.get(user_id)
        now_ts = time.time()
        if cached_q and (now_ts - cached_q[0]) < 120.0:
            storage_quota = cached_q[1]
        else:
            try:
                drive, _ = self._build_drive_client(user_id)
                about = drive.about().get(fields="storageQuota").execute()
                q = about.get("storageQuota") or {}
                storage_quota = {
                    "limit_bytes": int(q["limit"]) if q.get("limit") is not None else None,
                    "usage_bytes": int(q["usage"]) if q.get("usage") is not None else None,
                }
                self._quota_cache[user_id] = (now_ts, storage_quota)
            except GoogleDriveAuthError:
                needs_reconnect = True
                storage_quota = None
            except Exception:
                storage_quota = cached_q[1] if cached_q else None

        return {
            **base_info,
            "connected": True,
            "needs_reconnect": needs_reconnect,
            "google_email": acct.get("google_email"),
            "google_name": acct.get("google_name"),
            "last_folder_id": acct.get("last_folder_id") or "root",
            "last_folder_name": acct.get("last_folder_name") or "My Drive",
            "connected_at": acct.get("connected_at"),
            "storage_quota": storage_quota,
        }

    # ------------------------------------------------------------------
    # OAuth 2.0 PKCE Start & Callback
    # ------------------------------------------------------------------
    def start_oauth(self, user_id: str, redirect_uri: str) -> Dict[str, str]:
        client_cfg = self.get_oauth_client_config()
        if not client_cfg:
            raise GoogleDriveConfigError(
                "Google OAuth client credentials are not configured. Provide Client ID and Client Secret first."
            )
        self._validate_client_credentials(client_cfg.get("client_id", ""), client_cfg.get("client_secret", ""))

        state = secrets.token_urlsafe(32)
        code_verifier = secrets.token_urlsafe(64)
        digest = hashlib.sha256(code_verifier.encode("ascii")).digest()
        code_challenge = base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")

        now = time.time()
        with self._state_lock:
            # Prune expired states (> 10 minutes)
            expired = [k for k, v in self._pending_oauth_states.items() if v["expires_at"] <= now]
            for k in expired:
                self._pending_oauth_states.pop(k, None)

            self._pending_oauth_states[state] = {
                "user_id": user_id,
                "code_verifier": code_verifier,
                "redirect_uri": redirect_uri,
                "expires_at": now + 600.0,
            }

        params = {
            "client_id": client_cfg["client_id"],
            "redirect_uri": redirect_uri,
            "response_type": "code",
            "scope": " ".join(GOOGLE_DRIVE_SCOPES),
            "access_type": "offline",
            "prompt": "consent",
            "include_granted_scopes": "true",
            "state": state,
            "code_challenge": code_challenge,
            "code_challenge_method": "S256",
        }
        return {
            "auth_url": f"{client_cfg.get('auth_uri') or GOOGLE_AUTH_URL}?{urlencode(params)}",
            "state": state,
        }

    async def complete_oauth(self, code: str, state: str) -> Dict[str, Any]:
        with self._state_lock:
            pending = self._pending_oauth_states.pop(state, None)
        if not pending or pending["expires_at"] < time.time():
            raise GoogleDriveAuthError("Invalid or expired OAuth state parameter. Please initiate connection again.")

        client_cfg = self.get_oauth_client_config()
        if not client_cfg:
            raise GoogleDriveConfigError("Google OAuth client credentials missing on server.")

        token_payload = {
            "client_id": client_cfg["client_id"],
            "client_secret": client_cfg["client_secret"],
            "code": code,
            "code_verifier": pending["code_verifier"],
            "grant_type": "authorization_code",
            "redirect_uri": pending["redirect_uri"],
        }

        async with httpx.AsyncClient(timeout=20.0) as client:
            resp = await client.post(client_cfg.get("token_uri") or GOOGLE_TOKEN_URL, data=token_payload)
        if resp.status_code != 200:
            err_detail = "Google token exchange failed."
            try:
                err_data = resp.json()
                err_code = err_data.get("error", "")
                if err_code == "invalid_client":
                    err_detail = "Google rejected the configured Client ID or Client Secret (invalid_client). Please update your Google OAuth credentials and try again."
                else:
                    err_detail = err_data.get("error_description") or err_code or err_detail
            except Exception:
                pass
            raise GoogleDriveAuthError(err_detail)

        tok = resp.json()
        from datetime import datetime, timedelta
        expires_in = int(tok.get("expires_in", 3600))
        expiry_dt = datetime.utcnow() + timedelta(seconds=expires_in)
        granted_scopes = (tok.get("scope") or "").split() or GOOGLE_DRIVE_SCOPES

        creds = Credentials(
            token=tok["access_token"],
            refresh_token=tok.get("refresh_token"),
            token_uri=client_cfg.get("token_uri") or GOOGLE_TOKEN_URL,
            client_id=client_cfg["client_id"],
            client_secret=client_cfg["client_secret"],
            scopes=granted_scopes,
            expiry=expiry_dt,
        )

        def _fetch_about():
            srv = build("drive", "v3", credentials=creds, cache_discovery=False)
            return srv.about().get(fields="user(emailAddress,displayName),storageQuota").execute()

        about = await asyncio.to_thread(_fetch_about)
        user_info = about.get("user") or {}
        google_email = user_info.get("emailAddress")
        google_name = user_info.get("displayName")

        # Keep existing refresh token if Google omitted refresh_token on subsequent re-consents
        existing_acct = GoogleDriveRepository.get_account(pending["user_id"])
        if not creds.refresh_token and existing_acct:
            try:
                old_creds = self._deserialize_credentials(existing_acct["encrypted_tokens"], client_cfg)
                if old_creds.refresh_token:
                    creds.refresh_token = old_creds.refresh_token
            except Exception:
                pass

        last_fid = (existing_acct or {}).get("last_folder_id") or "root"
        last_fname = (existing_acct or {}).get("last_folder_name") or "My Drive"
        GoogleDriveRepository.save_account(
            user_id=pending["user_id"],
            google_email=google_email,
            google_name=google_name,
            encrypted_tokens=self._serialize_credentials(creds),
            last_folder_id=last_fid,
            last_folder_name=last_fname,
        )
        self._quota_cache.pop(pending["user_id"], None)
        return {
            "user_id": pending["user_id"],
            "google_email": google_email,
            "google_name": google_name,
        }

    async def disconnect(self, user_id: str) -> bool:
        self._quota_cache.pop(user_id, None)
        for k in [key for key in self._ensure_folder_cache if key[0] == user_id]:
            self._ensure_folder_cache.pop(k, None)
        acct = GoogleDriveRepository.get_account(user_id)
        if not acct:
            return False
        client_cfg = self.get_oauth_client_config()
        if client_cfg:
            try:
                creds = self._deserialize_credentials(acct["encrypted_tokens"], client_cfg)
                tok = creds.refresh_token or creds.token
                if tok:
                    async with httpx.AsyncClient(timeout=8.0) as client:
                        await client.post(GOOGLE_REVOKE_URL, params={"token": tok})
            except Exception:
                pass
        return GoogleDriveRepository.delete_account(user_id)

    # ------------------------------------------------------------------
    # Folder Browsing, Breadcrumbs, Folder Creation & Duplicate Check
    # ------------------------------------------------------------------
    def _resolve_breadcrumbs(self, drive_svc, folder_id: str) -> List[Dict[str, str]]:
        if not folder_id or folder_id == "root":
            return [{"id": "root", "name": "My Drive"}]
        trail: List[Dict[str, str]] = []
        cur = folder_id
        seen = set()
        for _ in range(12):
            if not cur or cur == "root" or cur in seen:
                break
            seen.add(cur)
            try:
                meta = drive_svc.files().get(fileId=cur, fields="id,name,parents", supportsAllDrives=True).execute()
                parents = meta.get("parents") or []
                if not parents and (meta.get("name") or "").strip().lower() == "my drive":
                    break
                trail.append({"id": meta["id"], "name": meta.get("name") or "Folder"})
                cur = parents[0] if parents else "root"
            except Exception:
                break
        trail.reverse()
        return [{"id": "root", "name": "My Drive"}] + trail

    def list_folders(self, user_id: str, parent_id: str = "root", search: Optional[str] = None) -> Dict[str, Any]:
        target_parent = (parent_id or "root").strip()
        drive_svc, _ = self._build_drive_client(user_id)
        try:
            breadcrumbs = self._resolve_breadcrumbs(drive_svc, target_parent)
            q_parts = [
                "mimeType = 'application/vnd.google-apps.folder'",
                "trashed = false",
            ]
            if search and search.strip():
                safe_q = _escape_drive_query_literal(search.strip())
                q_parts.append(f"name contains '{safe_q}'")
            else:
                safe_pid = _escape_drive_query_literal(target_parent)
                q_parts.append(f"'{safe_pid}' in parents")

            folders: List[Dict[str, Any]] = []
            page_token = None
            while len(folders) < 200:
                res = drive_svc.files().list(
                    q=" and ".join(q_parts),
                    spaces="drive",
                    fields="nextPageToken, files(id, name, parents, modifiedTime)",
                    orderBy="name_natural",
                    pageSize=100,
                    pageToken=page_token,
                    supportsAllDrives=True,
                    includeItemsFromAllDrives=True,
                ).execute()
                for f in res.get("files", []):
                    folders.append({
                        "id": f["id"],
                        "name": f.get("name") or "Untitled Folder",
                        "parents": f.get("parents") or [],
                        "modified_time": f.get("modifiedTime"),
                    })
                page_token = res.get("nextPageToken")
                if not page_token:
                    break

            current_name = breadcrumbs[-1]["name"] if breadcrumbs else "My Drive"
            return {
                "parent_id": target_parent,
                "current_folder_name": current_name,
                "breadcrumbs": breadcrumbs,
                "folders": folders,
            }
        except Exception as e:
            if isinstance(e, (GoogleDriveAuthError, GoogleDriveConfigError)):
                raise
            raise RuntimeError(_translate_google_error(e))

    def create_folder(self, user_id: str, name: str, parent_id: str = "root") -> Dict[str, Any]:
        clean_name = (name or "").strip()
        if not clean_name:
            raise ValueError("Folder name cannot be empty.")
        if len(clean_name) > 120:
            raise ValueError("Folder name is too long (max 120 characters).")

        target_parent = (parent_id or "root").strip()
        drive_svc, _ = self._build_drive_client(user_id)
        try:
            body: Dict[str, Any] = {
                "name": clean_name,
                "mimeType": "application/vnd.google-apps.folder",
                "parents": [target_parent],
            }
            created = drive_svc.files().create(
                body=body,
                fields="id, name, parents",
                supportsAllDrives=True,
            ).execute()
            return {
                "id": created["id"],
                "name": created.get("name") or clean_name,
                "parents": created.get("parents") or [target_parent],
            }
        except Exception as e:
            if isinstance(e, (GoogleDriveAuthError, GoogleDriveConfigError)):
                raise
            raise RuntimeError(_translate_google_error(e))

    def ensure_folder(self, user_id: str, name: str, parent_id: str = "root") -> Dict[str, Any]:
        """Find an existing non-trashed folder by exact name under parent_id, or create it once."""
        clean_name = (name or "").strip()
        if not clean_name:
            raise ValueError("Folder name cannot be empty.")
        if len(clean_name) > 120:
            raise ValueError("Folder name is too long (max 120 characters).")

        target_parent = (parent_id or "root").strip()
        cache_key = (user_id, target_parent, clean_name.lower())
        cached = self._ensure_folder_cache.get(cache_key)
        if cached and (time.time() - cached[0]) < 120.0:
            return {**cached[1], "created": False}

        drive_svc, _ = self._build_drive_client(user_id)
        try:
            safe_name = _escape_drive_query_literal(clean_name)
            safe_pid = _escape_drive_query_literal(target_parent)
            q = (
                f"mimeType = 'application/vnd.google-apps.folder' "
                f"and trashed = false "
                f"and name = '{safe_name}' "
                f"and '{safe_pid}' in parents"
            )
            res = drive_svc.files().list(
                q=q,
                spaces="drive",
                fields="files(id, name, parents)",
                pageSize=5,
                supportsAllDrives=True,
                includeItemsFromAllDrives=True,
            ).execute()
            existing = res.get("files") or []
            if existing:
                f = existing[0]
                info = {
                    "id": f["id"],
                    "name": f.get("name") or clean_name,
                    "parents": f.get("parents") or [target_parent],
                }
                self._ensure_folder_cache[cache_key] = (time.time(), info)
                return {**info, "created": False}
            created = self.create_folder(user_id, name=clean_name, parent_id=target_parent)
            self._ensure_folder_cache[cache_key] = (time.time(), created)
            return {**created, "created": True}
        except Exception as e:
            if isinstance(e, (GoogleDriveAuthError, GoogleDriveConfigError)):
                raise
            raise RuntimeError(_translate_google_error(e))

    # ------------------------------------------------------------------
    # Secure Local File Resolution & Duplicate Detection
    # ------------------------------------------------------------------
    def resolve_download_file(self, download_id: str, user_id: str, is_admin: bool = False) -> Tuple[Dict[str, Any], Path]:
        """Validates ownership, disk existence, and strict downloads-root containment."""
        user_filter = None if is_admin else user_id
        raw_item = DownloadRepository.get_raw_by_id_and_user(download_id, user_id=user_filter)
        if not raw_item:
            raise FileNotFoundError("Download item not found.")
        if raw_item.get("status") != "completed":
            raise ValueError("Only completed downloads can be uploaded to Google Drive.")

        output_path = raw_item.get("output_path")
        if not output_path:
            raise FileNotFoundError("Local file path is missing for this download.")

        settings = settings_manager.get_all()
        allowed_root = Path(settings["download_dir"]).resolve()
        file_path = Path(output_path).resolve()

        # Prevent path traversal outside SAVO downloads root
        if allowed_root not in file_path.parents and file_path != allowed_root:
            raise PermissionError("Access denied: file resides outside SAVO's downloads directory.")
        if not file_path.is_file():
            raise FileNotFoundError("Local media file is missing on disk.")

        return raw_item, file_path

    def check_duplicate(self, user_id: str, download_id: str, folder_id: str = "root", is_admin: bool = False) -> Dict[str, Any]:
        _, file_path = self.resolve_download_file(download_id, user_id, is_admin=is_admin)
        filename = file_path.name
        target_folder = (folder_id or "root").strip()
        drive_svc, _ = self._build_drive_client(user_id)
        try:
            safe_name = _escape_drive_query_literal(filename)
            safe_fid = _escape_drive_query_literal(target_folder)
            res = drive_svc.files().list(
                q=f"name = '{safe_name}' and '{safe_fid}' in parents and trashed = false",
                spaces="drive",
                fields="files(id, name, webViewLink, size)",
                pageSize=5,
                supportsAllDrives=True,
                includeItemsFromAllDrives=True,
            ).execute()
            matches = res.get("files", [])
            return {
                "filename": filename,
                "folder_id": target_folder,
                "exists": len(matches) > 0,
                "existing_file": matches[0] if matches else None,
            }
        except Exception as e:
            if isinstance(e, (GoogleDriveAuthError, GoogleDriveConfigError)):
                raise
            raise RuntimeError(_translate_google_error(e))

    # ------------------------------------------------------------------
    # Resumable File Upload Engine
    # ------------------------------------------------------------------
    async def start_upload(
        self,
        download_id: str,
        user_id: str,
        folder_id: str = "root",
        folder_name: str = "My Drive",
        conflict_mode: str = "keep_both",
        is_admin: bool = False,
        chunk_size_mb: Optional[int] = None,
        resume_session_uri: Optional[str] = None,
    ) -> Dict[str, Any]:
        # Guard against accidental duplicate concurrent uploads for same download
        existing_active = GoogleDriveRepository.get_active_for_download(download_id, user_id)
        if existing_active:
            raise ValueError("An upload for this file is already in progress.")

        _, file_path = self.resolve_download_file(download_id, user_id, is_admin=is_admin)
        # Validate credentials eagerly before creating the queued upload record
        self._get_valid_credentials(user_id)

        target_folder = (folder_id or "root").strip()
        clean_folder_name = (folder_name or "My Drive").strip() or "My Drive"
        GoogleDriveRepository.update_last_folder(user_id, target_folder, clean_folder_name)

        file_size = file_path.stat().st_size
        chunk_bytes = resolve_upload_chunk_size(file_size, requested_chunk_mb=chunk_size_mb)
        is_auto_chunk = chunk_size_mb is None and not (os.environ.get("SAVO_GDRIVE_CHUNK_SIZE_MB") or "").strip()
        upload_rec = GoogleDriveRepository.create_upload(
            download_id=download_id,
            user_id=user_id,
            folder_id=target_folder,
            folder_name=clean_folder_name,
            filename=file_path.name,
            file_size=file_size,
        )
        upload_id = upload_rec["id"]
        if resume_session_uri:
            GoogleDriveRepository.update_session_uri(upload_id, resume_session_uri)
        cancel_evt = threading.Event()
        self._cancel_flags[upload_id] = cancel_evt
        self._upload_metrics[upload_id] = {
            "speed_bps": 0.0,
            "speed_mbps": 0.0,
            "speed_str": "0.00 MB/s",
            "eta_seconds": None,
            "eta_str": "--:--",
            "chunk_size_bytes": chunk_bytes,
            "transfer_state": "active",
            "stalled_seconds": 0.0,
            "transfer_note": None,
        }
        enriched_rec = self.enrich_upload_record(upload_rec)

        await self._broadcast("gdrive_upload_status", enriched_rec)
        task = asyncio.create_task(
            self._run_upload_worker(
                upload_id=upload_id,
                user_id=user_id,
                file_path=file_path,
                folder_id=target_folder,
                conflict_mode=conflict_mode,
                cancel_evt=cancel_evt,
                chunk_size_bytes=chunk_bytes,
                auto_adapt_chunk=is_auto_chunk,
                resume_session_uri=resume_session_uri,
            )
        )
        self._active_tasks[upload_id] = task
        return enriched_rec

    async def retry_upload(self, upload_id: str, user_id: str, is_admin: bool = False) -> Dict[str, Any]:
        rec = GoogleDriveRepository.get_upload(upload_id)
        if not rec or (not is_admin and rec["user_id"] != user_id):
            raise FileNotFoundError("Google Drive upload record not found.")
        if rec["status"] in ("queued", "uploading"):
            raise ValueError("This upload is already running.")
        return await self.start_upload(
            download_id=rec["download_id"],
            user_id=rec["user_id"],
            folder_id=rec["folder_id"],
            folder_name=rec["folder_name"],
            conflict_mode="keep_both",
            is_admin=is_admin,
            resume_session_uri=rec.get("drive_session_uri"),
        )

    def _verify_drive_file_metadata(
        self,
        drive_svc,
        file_id: str,
        expected_size: int,
        fallback_mime: str,
        fallback_name: str,
        fallback_web_link: Optional[str],
    ) -> Dict[str, Any]:
        """
        Queries Google Drive API files().get after upload completion to verify file
        metadata (ID, size, mimeType, webViewLink) and check Google Drive video playback
        processing readiness (`videoMediaMetadata`).
        Pending video processing NEVER causes upload failure.
        """
        is_video = is_video_media(fallback_mime, fallback_name)
        result: Dict[str, Any] = {
            "id": file_id,
            "name": fallback_name,
            "mime_type": fallback_mime,
            "size": expected_size,
            "verified_size": expected_size,
            "metadata_verified": False,
            "processing_status": "processing" if is_video else "not_applicable",
            "web_link": fallback_web_link or (f"https://drive.google.com/file/d/{file_id}/view" if file_id else ""),
        }
        if not file_id:
            return result

        try:
            meta = drive_svc.files().get(
                fileId=file_id,
                fields="id, name, mimeType, size, webViewLink, trashed, videoMediaMetadata(width,height,durationMillis)",
                supportsAllDrives=True,
            ).execute()
            if isinstance(meta, dict) and meta.get("id"):
                if meta.get("trashed"):
                    raise RuntimeError("Uploaded file is marked as trashed in Google Drive.")

                meta_name = meta.get("name") or fallback_name
                meta_mime = meta.get("mimeType") or fallback_mime
                meta_size_raw = meta.get("size")
                meta_size = int(meta_size_raw) if meta_size_raw is not None else expected_size
                web_link = meta.get("webViewLink") or result["web_link"]

                video_flag = is_video_media(meta_mime, meta_name)
                if video_flag:
                    vmeta = meta.get("videoMediaMetadata") or {}
                    has_dims = int(vmeta.get("width") or 0) > 0 and int(vmeta.get("height") or 0) > 0
                    proc_status = "ready" if has_dims else "processing"
                else:
                    proc_status = "not_applicable"

                size_ok = (meta_size == expected_size) if (expected_size > 0 and meta_size_raw is not None) else True
                result.update({
                    "name": meta_name,
                    "mime_type": meta_mime,
                    "size": meta_size if meta_size > 0 else expected_size,
                    "verified_size": meta_size,
                    "metadata_verified": bool(size_ok),
                    "processing_status": proc_status,
                    "web_link": web_link,
                })
        except Exception as verify_err:
            if "trashed" in str(verify_err).lower():
                raise
            logger.warning(f"Post-upload Google Drive metadata verification note for {file_id}: {verify_err}")

        return result

    async def verify_upload_status(self, upload_id: str, user_id: str, is_admin: bool = False) -> Dict[str, Any]:
        """Refreshes Google Drive file metadata and playback processing status for a completed upload."""
        rec = GoogleDriveRepository.get_upload(upload_id)
        if not rec or (not is_admin and rec["user_id"] != user_id):
            raise FileNotFoundError("Google Drive upload record not found.")
        if rec["status"] != "completed" or not rec.get("drive_file_id"):
            return self.enrich_upload_record(rec)

        def _check():
            drive_svc, _ = self._build_drive_client(rec["user_id"])
            fname = rec.get("filename") or ""
            fallback_mime = rec.get("mime_type") or mimetypes.guess_type(fname)[0] or "application/octet-stream"
            return self._verify_drive_file_metadata(
                drive_svc=drive_svc,
                file_id=rec["drive_file_id"],
                expected_size=int(rec.get("file_size") or 0),
                fallback_mime=fallback_mime,
                fallback_name=fname,
                fallback_web_link=rec.get("drive_web_link"),
            )

        info = await asyncio.to_thread(_check)
        GoogleDriveRepository.update_upload_verification(
            upload_id=upload_id,
            metadata_verified=info["metadata_verified"],
            verified_size=info["verified_size"],
            mime_type=info["mime_type"],
            processing_status=info["processing_status"],
            drive_web_link=info["web_link"],
        )
        updated = self.enrich_upload_record(GoogleDriveRepository.get_upload(upload_id))
        if updated:
            await self._broadcast("gdrive_upload_status", updated)
        return updated

    async def cancel_upload(self, upload_id: str, user_id: str, is_admin: bool = False) -> bool:
        rec = GoogleDriveRepository.get_upload(upload_id)
        if not rec or (not is_admin and rec["user_id"] != user_id):
            raise FileNotFoundError("Google Drive upload record not found.")
        evt = self._cancel_flags.get(upload_id)
        if evt:
            evt.set()
        if rec["status"] in ("queued", "uploading"):
            GoogleDriveRepository.mark_upload_cancelled(upload_id)
            updated = self.enrich_upload_record(GoogleDriveRepository.get_upload(upload_id))
            if updated:
                await self._broadcast("gdrive_upload_cancelled", updated)
            return True
        return False

    def _stream_resumable_httpx(
        self,
        *,
        upload_id: str,
        user_id: str,
        creds: Credentials,
        file_path: Path,
        total_size: int,
        mime_type: str,
        folder_id: str,
        target_filename: str,
        replace_file_id: Optional[str],
        initial_chunk_bytes: int,
        auto_adapt_chunk: bool,
        resume_session_uri: Optional[str],
        cancel_evt: threading.Event,
        emit_fn,
        upload_base_url: Optional[str] = None,
        slice_bytes: int = UPLOAD_STREAM_SLICE_BYTES,
    ) -> Tuple[str, Optional[Dict[str, Any]], Dict[str, Any]]:
        """
        High-throughput resumable upload over httpx streaming PUTs:
        - 128 KiB streaming slices (vs httplib2's 8 KiB) for lower CPU/socket overhead
        - Real-time byte-level speed monitoring, slow vs stalled detection, and <0.3s cancel
        - Automatic Content-Range offset recovery and persistent drive_session_uri resume
        """
        base_url = (
            upload_base_url
            or os.environ.get("SAVO_GDRIVE_UPLOAD_BASE_URL")
            or "https://www.googleapis.com"
        ).rstrip("/")
        try:
            stall_warn_sec = max(0.5, float(os.environ.get("SAVO_GDRIVE_STALL_SEC", str(STALL_INACTIVITY_SEC))))
        except (TypeError, ValueError):
            stall_warn_sec = STALL_INACTIVITY_SEC
        try:
            stall_abort_sec = max(
                stall_warn_sec + 0.5,
                float(os.environ.get("SAVO_GDRIVE_STALL_ABORT_SEC", str(STALL_ABORT_SEC))),
            )
        except (TypeError, ValueError):
            stall_abort_sec = STALL_ABORT_SEC

        current_chunk = initial_chunk_bytes
        tracker = _UploadProgressTracker(
            total_size=total_size,
            chunk_size_bytes=current_chunk,
            stall_inactivity_sec=stall_warn_sec,
            stall_abort_sec=stall_abort_sec,
        )

        def _bearer_headers(force_refresh: bool = False) -> Dict[str, str]:
            if force_refresh or not creds.token or creds.expired:
                creds.refresh(GoogleAuthRequest())
                try:
                    self._persist_refreshed_creds(user_id, creds)
                except Exception:
                    pass
            return {"Authorization": f"Bearer {creds.token}"}

        def _new_client() -> httpx.Client:
            return httpx.Client(
                timeout=httpx.Timeout(connect=20.0, read=120.0, write=120.0, pool=20.0),
                limits=httpx.Limits(max_keepalive_connections=5, max_connections=10, keepalive_expiry=60.0),
                follow_redirects=False,
            )

        client_lock = threading.Lock()
        active_client: List[Optional[httpx.Client]] = [_new_client()]

        def _get_client() -> httpx.Client:
            with client_lock:
                c = active_client[0]
                if c is None or c.is_closed:
                    c = _new_client()
                    active_client[0] = c
                return c

        def _close_client():
            with client_lock:
                c = active_client[0]
                if c is not None and not c.is_closed:
                    try:
                        c.close()
                    except Exception:
                        pass

        stop_monitor = threading.Event()

        def _monitor_loop():
            last_ws_emit = 0.0
            last_db_commit = 0.0
            last_db_bytes = -1
            while not stop_monitor.wait(0.45):
                if cancel_evt.is_set():
                    _close_client()
                    break
                inactivity = tracker.check_inactivity()
                if not tracker.is_awaiting_ack() and inactivity >= stall_abort_sec:
                    tracker.aborted_due_to_stall = True
                    snap = tracker.snapshot()
                    self._upload_metrics[upload_id] = {k: v for k, v in snap.items() if k not in ("uploaded_bytes", "file_size", "progress_percent")}
                    emit_fn("gdrive_upload_progress", {"id": upload_id, "status": "uploading", **snap})
                    _close_client()
                    continue

                snap = tracker.snapshot()
                self._upload_metrics[upload_id] = {k: v for k, v in snap.items() if k not in ("uploaded_bytes", "file_size", "progress_percent")}
                now = time.monotonic()
                if now - last_ws_emit >= 0.45:
                    emit_fn("gdrive_upload_progress", {"id": upload_id, "status": "uploading", **snap})
                    last_ws_emit = now
                if now - last_db_commit >= 1.0 and snap["uploaded_bytes"] > last_db_bytes:
                    try:
                        GoogleDriveRepository.update_upload_progress(
                            upload_id, snap["uploaded_bytes"], snap["progress_percent"], status="uploading"
                        )
                        last_db_bytes = snap["uploaded_bytes"]
                    except Exception:
                        pass
                    last_db_commit = now

        monitor_thread = threading.Thread(target=_monitor_loop, daemon=True)
        monitor_thread.start()

        try:
            session_uri = resume_session_uri
            offset = 0

            # Query server for committed offset if resuming a stored session URI
            if session_uri:
                try:
                    probe = _get_client().put(
                        session_uri,
                        headers={**_bearer_headers(), "Content-Range": f"bytes */{total_size}", "Content-Length": "0"},
                    )
                    if probe.status_code == 401:
                        probe = _get_client().put(
                            session_uri,
                            headers={**_bearer_headers(force_refresh=True), "Content-Range": f"bytes */{total_size}", "Content-Length": "0"},
                        )
                    if probe.status_code in (200, 201):
                        resp_json = probe.json()
                        tracker.record_bytes(total_size)
                        return ("completed", resp_json, tracker.snapshot())
                    if probe.status_code == 308:
                        confirmed = _parse_drive_range_header(probe.headers.get("range"))
                        offset = min(total_size, confirmed or 0)
                        tracker.reset_offset(offset)
                    else:
                        session_uri = None
                        offset = 0
                except Exception:
                    session_uri = None
                    offset = 0

            if not session_uri:
                if replace_file_id:
                    init_url = f"{base_url}/upload/drive/v3/files/{replace_file_id}?uploadType=resumable&fields=id,name,webViewLink,size&supportsAllDrives=true"
                    init_method = "PATCH"
                    init_body = b""
                else:
                    init_url = f"{base_url}/upload/drive/v3/files?uploadType=resumable&fields=id,name,webViewLink,size&supportsAllDrives=true"
                    init_method = "POST"
                    init_body = json.dumps({"name": target_filename, "parents": [folder_id]}).encode("utf-8")

                init_headers = {
                    **_bearer_headers(),
                    "X-Upload-Content-Type": mime_type,
                    "X-Upload-Content-Length": str(total_size),
                    "Content-Type": "application/json; charset=UTF-8",
                }
                t_init0 = time.perf_counter()
                init_resp = _get_client().request(init_method, init_url, content=init_body, headers=init_headers)
                if init_resp.status_code == 401:
                    init_headers.update(_bearer_headers(force_refresh=True))
                    init_resp = _get_client().request(init_method, init_url, content=init_body, headers=init_headers)
                tracker.session_init_ms = (time.perf_counter() - t_init0) * 1000.0
                if init_resp.status_code != 200 or "location" not in {k.lower(): v for k, v in init_resp.headers.items()}:
                    raise RuntimeError(f"Google Drive error ({init_resp.status_code}): Could not start resumable upload session.")
                session_uri = init_resp.headers.get("location") or init_resp.headers.get("Location")
                GoogleDriveRepository.update_session_uri(upload_id, session_uri)

            tracker.mark_transfer_started(offset)
            max_resume_attempts = 5
            resume_attempts = 0
            completed_json: Optional[Dict[str, Any]] = None

            while completed_json is None:
                if cancel_evt.is_set():
                    return ("cancelled", None, tracker.snapshot())

                chunk_len = min(current_chunk, max(0, total_size - offset)) if total_size > 0 else 0
                headers = {
                    **_bearer_headers(),
                    "Content-Length": str(chunk_len),
                }
                if total_size > 0 and chunk_len > 0:
                    headers["Content-Range"] = f"bytes {offset}-{offset + chunk_len - 1}/{total_size}"

                try:
                    t_put0 = time.monotonic()
                    content_arg = (
                        _stream_file_slice(file_path, offset, chunk_len, slice_bytes, tracker, cancel_evt)
                        if chunk_len > 0
                        else b""
                    )
                    resp = _get_client().put(session_uri, content=content_arg, headers=headers)
                    t_put1 = time.monotonic()
                    ack_t0 = tracker.ack_wait_started_t if tracker.ack_wait_started_t >= t_put0 else t_put1
                    send_ms = max(0.0, (ack_t0 - t_put0) * 1000.0)
                    ack_ms = max(0.0, (t_put1 - ack_t0) * 1000.0)
                    if cancel_evt.is_set():
                        return ("cancelled", None, tracker.snapshot())

                    if resp.status_code == 401:
                        tracker.record_chunk_timing(send_ms, ack_ms, completed=False)
                        _bearer_headers(force_refresh=True)
                        resume_attempts += 1
                        if resume_attempts > max_resume_attempts:
                            raise GoogleDriveAuthError("Google Drive authorization expired during upload.")
                        continue

                    if resp.status_code == 308:
                        tracker.record_chunk_timing(send_ms, ack_ms, completed=True)
                        confirmed = _parse_drive_range_header(resp.headers.get("range"))
                        new_offset = confirmed if confirmed is not None else (offset + chunk_len)
                        offset = min(total_size, new_offset)
                        tracker.reset_offset(offset, resumed=False)
                        resume_attempts = 0
                        if auto_adapt_chunk and tracker.smoothed_bps > 0:
                            current_chunk = adapt_chunk_size_for_speed(tracker.smoothed_bps)
                            tracker.set_chunk_size(current_chunk)
                        GoogleDriveRepository.update_upload_progress(
                            upload_id, offset, round(min(99.9, (offset / max(1, total_size)) * 100.0), 1), status="uploading"
                        )
                        continue

                    if resp.status_code in (200, 201):
                        tracker.record_chunk_timing(send_ms, ack_ms, completed=True)
                        completed_json = resp.json()
                        break

                    tracker.set_awaiting_ack(False)
                    if resp.status_code in (429, 500, 502, 503, 504):
                        raise RuntimeError(f"Transient HTTP {resp.status_code}")

                    if resp.status_code in (404, 410):
                        raise RuntimeError("Google Drive resumable session expired (404/410).")

                    err_msg = f"Google Drive error ({resp.status_code})"
                    try:
                        err_msg = resp.json().get("error", {}).get("message") or err_msg
                    except Exception:
                        pass
                    raise RuntimeError(err_msg)

                except InterruptedError:
                    return ("cancelled", None, tracker.snapshot())
                except Exception as exc:
                    tracker.set_awaiting_ack(False)
                    if cancel_evt.is_set():
                        return ("cancelled", None, tracker.snapshot())
                    resume_attempts += 1
                    is_stall_abort = tracker.aborted_due_to_stall
                    is_transient = is_stall_abort or isinstance(
                        exc, (httpx.TimeoutException, httpx.TransportError, OSError, RuntimeError)
                    ) and ("Transient HTTP" in str(exc) or not isinstance(exc, RuntimeError) or is_stall_abort)
                    if not is_transient or resume_attempts > max_resume_attempts:
                        raise

                    # Drop potentially stalled TCP connection and apply exponential backoff before probing offset
                    _close_client()
                    time.sleep(min(16.0, 1.0 * (2 ** max(0, resume_attempts - 1))))
                    try:
                        probe = _get_client().put(
                            session_uri,
                            headers={**_bearer_headers(), "Content-Range": f"bytes */{total_size}", "Content-Length": "0"},
                        )
                        if probe.status_code in (200, 201):
                            completed_json = probe.json()
                            break
                        if probe.status_code == 308:
                            confirmed = _parse_drive_range_header(probe.headers.get("range"))
                            if confirmed is not None:
                                offset = min(total_size, confirmed)
                            tracker.reset_offset(offset, resumed=True)
                    except Exception:
                        tracker.reset_offset(offset, resumed=True)

            return ("completed", completed_json, tracker.snapshot())
        finally:
            stop_monitor.set()
            monitor_thread.join(timeout=2.0)
            _close_client()

    async def _run_upload_worker(
        self,
        upload_id: str,
        user_id: str,
        file_path: Path,
        folder_id: str,
        conflict_mode: str,
        cancel_evt: threading.Event,
        chunk_size_bytes: Optional[int] = None,
        auto_adapt_chunk: bool = False,
        resume_session_uri: Optional[str] = None,
    ):
        loop = asyncio.get_running_loop()

        def _emit_threadsafe(event_type: str, payload: Dict[str, Any]):
            if self._broadcast_fn:
                try:
                    asyncio.run_coroutine_threadsafe(self._broadcast(event_type, payload), loop)
                except Exception:
                    pass

        def _blocking_resumable_upload():
            if cancel_evt.is_set():
                return ("cancelled", None)

            drive_svc, creds = self._build_drive_client(user_id)
            filename = file_path.name
            total_size = file_path.stat().st_size
            effective_chunk = chunk_size_bytes or resolve_upload_chunk_size(total_size)
            try:
                max_retries = max(0, min(5, int(os.environ.get("SAVO_GDRIVE_MAX_RETRIES", "2"))))
            except (TypeError, ValueError):
                max_retries = 2

            guessed_type, _ = mimetypes.guess_type(filename)
            mime_type = guessed_type or "application/octet-stream"

            replace_file_id: Optional[str] = None
            target_filename = filename

            if conflict_mode in ("overwrite", "rename"):
                safe_name = _escape_drive_query_literal(filename)
                safe_fid = _escape_drive_query_literal(folder_id)
                existing_res = drive_svc.files().list(
                    q=f"name = '{safe_name}' and '{safe_fid}' in parents and trashed = false",
                    spaces="drive",
                    fields="files(id, name)",
                    pageSize=20,
                    supportsAllDrives=True,
                    includeItemsFromAllDrives=True,
                ).execute()
                existing_files = existing_res.get("files", [])
                if existing_files:
                    if conflict_mode == "overwrite":
                        replace_file_id = existing_files[0]["id"]
                    elif conflict_mode == "rename":
                        stem = file_path.stem
                        suffix = file_path.suffix
                        target_filename = f"{stem} (copy {int(time.time()) % 10000}){suffix}"

            # Real Google Drive API clients use high-throughput streaming httpx resumable PUTs;
            # mocked googleapiclient resources keep clean MediaFileUpload compatibility for tests.
            is_real_drive_client = type(drive_svc).__module__.startswith("googleapiclient.")
            if is_real_drive_client or os.environ.get("SAVO_GDRIVE_UPLOAD_BASE_URL"):
                GoogleDriveRepository.update_upload_progress(upload_id, 0, 0.0, status="uploading")
                t_start = time.monotonic()
                outcome, response, snap = self._stream_resumable_httpx(
                    upload_id=upload_id,
                    user_id=user_id,
                    creds=creds,
                    file_path=file_path,
                    total_size=total_size,
                    mime_type=mime_type,
                    folder_id=folder_id,
                    target_filename=target_filename,
                    replace_file_id=replace_file_id,
                    initial_chunk_bytes=effective_chunk,
                    auto_adapt_chunk=auto_adapt_chunk,
                    resume_session_uri=resume_session_uri,
                    cancel_evt=cancel_evt,
                    emit_fn=_emit_threadsafe,
                )
                if outcome == "cancelled" or not response:
                    return ("cancelled", None)
                file_id = response.get("id", "")
                api_name = response.get("name") or target_filename
                api_size = int(response.get("size") or total_size)
                api_web_link = response.get("webViewLink") or (
                    f"https://drive.google.com/file/d/{file_id}/view" if file_id else ""
                )
                tv0 = time.perf_counter()
                verified = self._verify_drive_file_metadata(
                    drive_svc=drive_svc,
                    file_id=file_id,
                    expected_size=total_size,
                    fallback_mime=mime_type,
                    fallback_name=api_name,
                    fallback_web_link=api_web_link,
                )
                diag = dict(snap.get("diagnostics") or {})
                diag["verify_ms"] = round((time.perf_counter() - tv0) * 1000.0, 1)
                diag["phase"] = "completed"
                total_elapsed = max(0.001, time.monotonic() - t_start)
                final_avg_bps = total_size / total_elapsed
                self._upload_metrics[upload_id] = {
                    "speed_bps": round(final_avg_bps, 1),
                    "speed_mbps": round(final_avg_bps / (1024 * 1024), 2),
                    "speed_str": format_upload_speed(final_avg_bps),
                    "eta_seconds": 0,
                    "eta_str": "00:00",
                    "chunk_size_bytes": snap.get("chunk_size_bytes", effective_chunk),
                    "transfer_state": "active",
                    "stalled_seconds": 0.0,
                    "transfer_note": None,
                    "diagnostics": diag,
                }
                return ("completed", {
                    "id": file_id,
                    "name": verified["name"],
                    "webViewLink": verified["web_link"],
                    "size": verified["size"] or api_size,
                    "verified_size": verified["verified_size"],
                    "metadata_verified": verified["metadata_verified"],
                    "mime_type": verified["mime_type"],
                    "processing_status": verified["processing_status"],
                })

            media = MediaFileUpload(
                str(file_path),
                mimetype=mime_type,
                chunksize=effective_chunk,
                resumable=True,
            )

            try:
                GoogleDriveRepository.update_upload_progress(upload_id, 0, 0.0, status="uploading")
                init_metrics = {
                    "speed_bps": 0.0,
                    "speed_mbps": 0.0,
                    "speed_str": "0.00 MB/s",
                    "eta_seconds": None,
                    "eta_str": "--:--",
                    "chunk_size_bytes": effective_chunk,
                }
                self._upload_metrics[upload_id] = init_metrics
                _emit_threadsafe("gdrive_upload_progress", {
                    "id": upload_id,
                    "uploaded_bytes": 0,
                    "file_size": total_size,
                    "progress_percent": 0.0,
                    "status": "uploading",
                    **init_metrics,
                })

                if replace_file_id:
                    request = drive_svc.files().update(
                        fileId=replace_file_id,
                        media_body=media,
                        fields="id, name, webViewLink, size",
                        supportsAllDrives=True,
                    )
                else:
                    body = {"name": target_filename, "parents": [folder_id]}
                    request = drive_svc.files().create(
                        body=body,
                        media_body=media,
                        fields="id, name, webViewLink, size",
                        supportsAllDrives=True,
                    )

                response = None
                last_db_commit = 0.0
                start_t = time.monotonic()
                prev_t = start_t
                prev_bytes = 0
                smoothed_bps = 0.0

                while response is None:
                    if cancel_evt.is_set():
                        return ("cancelled", None)

                    status, response = request.next_chunk(num_retries=max_retries)
                    now_t = time.monotonic()
                    if status:
                        uploaded = int(status.resumable_progress)
                        pct = round(min(99.9, status.progress() * 100.0), 1)
                        dt = max(0.001, now_t - prev_t)
                        delta_bytes = max(0, uploaded - prev_bytes)
                        inst_bps = delta_bytes / dt
                        overall_bps = uploaded / max(0.001, now_t - start_t)
                        if delta_bytes > 0:
                            smoothed_bps = (
                                (0.7 * inst_bps + 0.3 * overall_bps)
                                if smoothed_bps == 0.0
                                else (0.6 * smoothed_bps + 0.4 * inst_bps)
                            )
                        prev_t = now_t
                        prev_bytes = uploaded

                        remaining = max(0, total_size - uploaded)
                        eta_sec = max(0, int(round(remaining / smoothed_bps))) if smoothed_bps > 0 else None
                        metrics = {
                            "speed_bps": round(smoothed_bps, 1),
                            "speed_mbps": round(smoothed_bps / (1024 * 1024), 2),
                            "speed_str": format_upload_speed(smoothed_bps),
                            "eta_seconds": eta_sec,
                            "eta_str": format_eta(eta_sec),
                            "chunk_size_bytes": effective_chunk,
                            "transfer_state": "slow" if (0 < smoothed_bps < SLOW_SPEED_THRESHOLD_BPS and (now_t - start_t) >= 3.0) else "active",
                            "stalled_seconds": 0.0,
                            "transfer_note": (
                                f"Slow upload ({format_upload_speed(smoothed_bps)}) — transfer is active"
                                if (0 < smoothed_bps < SLOW_SPEED_THRESHOLD_BPS and (now_t - start_t) >= 3.0)
                                else None
                            ),
                        }
                        self._upload_metrics[upload_id] = metrics

                        if now_t - last_db_commit >= 0.8:
                            GoogleDriveRepository.update_upload_progress(upload_id, uploaded, pct, status="uploading")
                            last_db_commit = now_t
                        _emit_threadsafe("gdrive_upload_progress", {
                            "id": upload_id,
                            "uploaded_bytes": uploaded,
                            "file_size": total_size,
                            "progress_percent": pct,
                            "status": "uploading",
                            **metrics,
                        })

                if cancel_evt.is_set():
                    return ("cancelled", None)

                total_elapsed = max(0.001, time.monotonic() - start_t)
                final_avg_bps = total_size / total_elapsed
                self._upload_metrics[upload_id] = {
                    "speed_bps": round(final_avg_bps, 1),
                    "speed_mbps": round(final_avg_bps / (1024 * 1024), 2),
                    "speed_str": format_upload_speed(final_avg_bps),
                    "eta_seconds": 0,
                    "eta_str": "00:00",
                    "chunk_size_bytes": effective_chunk,
                }

                file_id = response.get("id", "")
                api_name = response.get("name") or target_filename
                api_size = int(response.get("size") or total_size)
                api_web_link = response.get("webViewLink") or (
                    f"https://drive.google.com/file/d/{file_id}/view" if file_id else ""
                )
                verified = self._verify_drive_file_metadata(
                    drive_svc=drive_svc,
                    file_id=file_id,
                    expected_size=total_size,
                    fallback_mime=mime_type,
                    fallback_name=api_name,
                    fallback_web_link=api_web_link,
                )

                return ("completed", {
                    "id": file_id,
                    "name": verified["name"],
                    "webViewLink": verified["web_link"],
                    "size": verified["size"] or api_size,
                    "verified_size": verified["verified_size"],
                    "metadata_verified": verified["metadata_verified"],
                    "mime_type": verified["mime_type"],
                    "processing_status": verified["processing_status"],
                })
            finally:
                fd = getattr(media, "_fd", None)
                if fd is not None:
                    try:
                        fd.close()
                    except Exception:
                        pass

        try:
            outcome, info = await asyncio.to_thread(_blocking_resumable_upload)
            if outcome == "cancelled":
                GoogleDriveRepository.mark_upload_cancelled(upload_id)
                rec = self.enrich_upload_record(GoogleDriveRepository.get_upload(upload_id))
                if rec:
                    await self._broadcast("gdrive_upload_cancelled", rec)
            elif outcome == "completed" and info:
                GoogleDriveRepository.mark_upload_completed(
                    upload_id=upload_id,
                    drive_file_id=info["id"],
                    drive_web_link=info["webViewLink"],
                    file_size=info["size"],
                    metadata_verified=info["metadata_verified"],
                    verified_size=info["verified_size"],
                    mime_type=info["mime_type"],
                    processing_status=info["processing_status"],
                )
                rec = self.enrich_upload_record(GoogleDriveRepository.get_upload(upload_id))
                if rec:
                    await self._broadcast("gdrive_upload_completed", rec)
        except Exception as e:
            if cancel_evt.is_set():
                GoogleDriveRepository.mark_upload_cancelled(upload_id)
                rec = self.enrich_upload_record(GoogleDriveRepository.get_upload(upload_id))
                if rec:
                    await self._broadcast("gdrive_upload_cancelled", rec)
            else:
                friendly = _translate_google_error(e)
                logger.warning(f"Google Drive upload {upload_id} failed: {friendly}")
                GoogleDriveRepository.mark_upload_failed(upload_id, friendly)
                rec = self.enrich_upload_record(GoogleDriveRepository.get_upload(upload_id))
                if rec:
                    await self._broadcast("gdrive_upload_failed", rec)
        finally:
            self._active_tasks.pop(upload_id, None)
            self._cancel_flags.pop(upload_id, None)


google_drive_service = GoogleDriveService()
