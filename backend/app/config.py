"""
SAVO — Configuration management and settings persistence.
"""
import os
import sys
import shutil
import sqlite3
from contextlib import contextmanager
from pathlib import Path
from typing import Dict, Any, Optional

# Base directories
BASE_DIR = Path(__file__).resolve().parent.parent.parent
DOWNLOADS_DIR = Path(os.environ.get("SAVO_DOWNLOAD_DIR") or os.environ.get("DOWNLOAD_DIR") or (BASE_DIR / "downloads"))
DB_PATH = BASE_DIR / "app_data.db"

# Ensure download directories exist
for sub in ["Original", "Editing", "Audio"]:
    (DOWNLOADS_DIR / sub).mkdir(parents=True, exist_ok=True)


def detect_ffmpeg_path() -> Optional[str]:
    """Detect FFmpeg executable path dynamically on the system."""
    # 0. Check environment variable override
    env_path = os.environ.get("FFMPEG_PATH")
    if env_path and Path(env_path).exists():
        return env_path

    # 1. Check system PATH
    found = shutil.which("ffmpeg") or shutil.which("ffmpeg.exe")
    if found:
        return found

    # 2. Check WinGet known package path
    winget_base = Path.home() / "AppData" / "Local" / "Microsoft" / "WinGet" / "Packages"
    if winget_base.exists():
        for p in winget_base.glob("**/ffmpeg.exe"):
            if p.is_file():
                return str(p)

    # 3. Check common Windows Program Files paths
    common_paths = [
        Path("C:/ffmpeg/bin/ffmpeg.exe"),
        Path("C:/Program Files/ffmpeg/bin/ffmpeg.exe"),
        Path("C:/Program Files (x86)/ffmpeg/bin/ffmpeg.exe"),
    ]
    for p in common_paths:
        if p.exists():
            return str(p)

    return None


def detect_ytdlp_path() -> Optional[str]:
    """Detect yt-dlp executable path dynamically across environments."""
    # 0. Check environment variable override
    env_path = os.environ.get("YTDLP_PATH")
    if env_path and Path(env_path).exists():
        return env_path

    # 1. Check system PATH
    found = shutil.which("yt-dlp") or shutil.which("yt-dlp.exe")
    if found:
        return found

    # 2. Check user profile tools and downloads folder dynamically
    user_home = Path.home()
    candidate_paths = [
        user_home / "Downloads" / "yt downloads" / "yt-dlp.exe",
        user_home / "Downloads" / "yt-dlp.exe",
        user_home / "bin" / "yt-dlp.exe",
        BASE_DIR / "bin" / "yt-dlp.exe",
        BASE_DIR / "yt-dlp.exe",
    ]
    for p in candidate_paths:
        if p.is_file():
            return str(p)

    # 3. Fallback: Python module runner indicator
    return sys.executable + " -m yt_dlp"


def detect_node_path() -> Optional[str]:
    """Detect Node.js executable path for JS interpretation."""
    env_path = os.environ.get("NODE_PATH")
    if env_path and Path(env_path).exists():
        return env_path

    found = shutil.which("node") or shutil.which("node.exe")
    if found:
        return found
    common = Path("C:/Program Files/nodejs/node.exe")
    if common.exists():
        return str(common)
    return None


class SettingsManager:
    """Manages application settings stored in SQLite."""

    def __init__(self, db_path: Path = DB_PATH):
        self.db_path = db_path
        self._init_settings_table()

    @contextmanager
    def _get_connection(self):
        conn = sqlite3.connect(self.db_path, timeout=10.0)
        conn.row_factory = sqlite3.Row
        try:
            yield conn
        finally:
            conn.close()

    def _init_settings_table(self):
        with self._get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute("""
                CREATE TABLE IF NOT EXISTS settings (
                    key TEXT PRIMARY KEY,
                    value TEXT NOT NULL
                )
            """)
            conn.commit()

        # Seed defaults if not present
        defaults = {
            "ytdlp_path": detect_ytdlp_path() or "yt-dlp",
            "ffmpeg_path": detect_ffmpeg_path() or "ffmpeg",
            "node_path": detect_node_path() or "node",
            "download_dir": str(DOWNLOADS_DIR),
            "default_quality": "best",
            "default_mode": "original",
            "default_audio_format": "mp3",
            "max_concurrent_downloads": "2"
        }
        for k, v in defaults.items():
            if self.get(k) is None:
                self.set(k, v)

    def get(self, key: str, default: Optional[str] = None) -> Optional[str]:
        with self._get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute("SELECT value FROM settings WHERE key = ?", (key,))
            row = cursor.fetchone()
            if row:
                return row["value"]
            return default

    def set(self, key: str, value: str):
        with self._get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute("""
                INSERT INTO settings (key, value) VALUES (?, ?)
                ON CONFLICT(key) DO UPDATE SET value=excluded.value
            """, (key, str(value)))
            conn.commit()

    def get_all(self) -> Dict[str, Any]:
        with self._get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute("SELECT key, value FROM settings")
            rows = cursor.fetchall()
            data = {row["key"]: row["value"] for row in rows}

            # Format types
            return {
                "ytdlp_path": data.get("ytdlp_path", "yt-dlp"),
                "ffmpeg_path": data.get("ffmpeg_path", "ffmpeg"),
                "node_path": data.get("node_path", "node"),
                "download_dir": data.get("download_dir", str(DOWNLOADS_DIR)),
                "default_quality": data.get("default_quality", "best"),
                "default_mode": data.get("default_mode", "original"),
                "default_audio_format": data.get("default_audio_format", "mp3"),
                "max_concurrent_downloads": int(data.get("max_concurrent_downloads", 2)),
            }

    def update_all(self, updates: Dict[str, Any]):
        for k, v in updates.items():
            if v is not None:
                self.set(k, str(v))


settings_manager = SettingsManager()
