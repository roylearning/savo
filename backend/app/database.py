"""
Database models and operations using SQLite for download management.
"""
import json
import sqlite3
import uuid
import secrets
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import List, Optional, Dict, Any, Tuple

from .config import DB_PATH


def get_db():
    conn = sqlite3.connect(DB_PATH, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    return conn


def init_db():
    with get_db() as conn:
        cursor = conn.cursor()
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS downloads (
                id TEXT PRIMARY KEY,
                url TEXT NOT NULL,
                title TEXT,
                uploader TEXT,
                duration INTEGER,
                thumbnail TEXT,
                selected_quality TEXT NOT NULL,
                download_mode TEXT NOT NULL,
                audio_format TEXT DEFAULT 'mp3',
                status TEXT NOT NULL,  -- queued, downloading, processing, completed, failed, cancelled
                stage TEXT DEFAULT 'request_received',
                progress_percent REAL DEFAULT 0.0,
                speed TEXT DEFAULT '',
                eta TEXT DEFAULT '',
                downloaded_size_str TEXT DEFAULT '',
                total_size_str TEXT DEFAULT '',
                total_bytes INTEGER DEFAULT 0,
                downloaded_bytes INTEGER DEFAULT 0,
                output_path TEXT,
                file_size INTEGER DEFAULT 0,
                error_message TEXT,
                logs TEXT DEFAULT '[]',
                created_at TEXT NOT NULL,
                completed_at TEXT
            )
        """)
        # Safe migration if table already exists without newer columns
        cursor.execute("PRAGMA table_info(downloads)")
        columns = [row["name"] for row in cursor.fetchall()]
        if "stage" not in columns:
            cursor.execute("ALTER TABLE downloads ADD COLUMN stage TEXT DEFAULT 'request_received'")
        if "downloaded_size_str" not in columns:
            cursor.execute("ALTER TABLE downloads ADD COLUMN downloaded_size_str TEXT DEFAULT ''")
        if "total_size_str" not in columns:
            cursor.execute("ALTER TABLE downloads ADD COLUMN total_size_str TEXT DEFAULT ''")
        if "logs" not in columns:
            cursor.execute("ALTER TABLE downloads ADD COLUMN logs TEXT DEFAULT '[]'")
        if "access_token" not in columns:
            cursor.execute("ALTER TABLE downloads ADD COLUMN access_token TEXT DEFAULT ''")
        if "user_id" not in columns:
            cursor.execute("ALTER TABLE downloads ADD COLUMN user_id TEXT DEFAULT 'local'")

        cursor.execute("CREATE INDEX IF NOT EXISTS idx_status ON downloads(status)")
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_created_at ON downloads(created_at DESC)")
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_downloads_user_id ON downloads(user_id)")

        # Create multi-user account tables
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS users (
                id TEXT PRIMARY KEY,
                email TEXT UNIQUE NOT NULL,
                password_hash TEXT NOT NULL,
                role TEXT DEFAULT 'user',
                storage_limit_bytes INTEGER DEFAULT 10737418240, -- 10 GB default
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
        """)
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_users_email ON users(email)")

        cursor.execute("""
            CREATE TABLE IF NOT EXISTS sessions (
                id TEXT PRIMARY KEY,
                user_id TEXT NOT NULL,
                expires_at REAL NOT NULL,
                created_at TEXT NOT NULL,
                FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
            )
        """)
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id)")
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at)")

        cursor.execute("""
            CREATE TABLE IF NOT EXISTS user_settings (
                user_id TEXT PRIMARY KEY,
                default_quality TEXT DEFAULT 'best',
                default_mode TEXT DEFAULT 'original',
                default_audio_format TEXT DEFAULT 'mp3',
                FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
            )
        """)
        conn.commit()


def _format_item(row: Optional[sqlite3.Row]) -> Optional[Dict[str, Any]]:
    if not row:
        return None
    d = dict(row)
    # Parse logs JSON
    try:
        d["logs"] = json.loads(d.get("logs") or "[]")
    except Exception:
        d["logs"] = []

    # Sanitize output_path to prevent revealing server internal filesystem paths
    raw_path = d.get("output_path")
    if raw_path:
        try:
            from .config import settings_manager
            dl_dir = Path(settings_manager.get_all()["download_dir"]).resolve()
            p = Path(raw_path).resolve()
            if dl_dir in p.parents or p == dl_dir:
                d["output_path"] = str(p.relative_to(dl_dir)).replace("\\", "/")
            else:
                d["output_path"] = p.name
        except Exception:
            d["output_path"] = Path(raw_path).name

    return d


class DownloadRepository:
    """Repository for download persistence."""

    @staticmethod
    def create(url: str, title: Optional[str], uploader: Optional[str],
               duration: Optional[int], thumbnail: Optional[str],
               selected_quality: str, download_mode: str,
               audio_format: str = "mp3", user_id: str = "local", id: Optional[str] = None) -> Dict[str, Any]:
        item_id = id or str(uuid.uuid4())
        access_token = secrets.token_urlsafe(24)
        now = datetime.now(timezone.utc).isoformat()
        initial_log = [{
            "timestamp": now,
            "stage": "request_received",
            "message": f"Download request received for: {title or url} [{selected_quality}, {download_mode} mode]"
        }]

        with get_db() as conn:
            cursor = conn.cursor()
            cursor.execute("""
                INSERT INTO downloads (
                    id, url, title, uploader, duration, thumbnail,
                    selected_quality, download_mode, audio_format,
                    status, stage, progress_percent, speed, eta,
                    downloaded_size_str, total_size_str,
                    total_bytes, downloaded_bytes, logs, created_at,
                    access_token, user_id
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', 'request_received', 0.0, '', '', '', '', 0, 0, ?, ?, ?, ?)
            """, (
                item_id, url, title, uploader, duration, thumbnail,
                selected_quality, download_mode, audio_format,
                json.dumps(initial_log), now, access_token, user_id
            ))
            conn.commit()
            return DownloadRepository.get_by_id(item_id)

    @staticmethod
    def get_by_id(item_id: str) -> Optional[Dict[str, Any]]:
        with get_db() as conn:
            cursor = conn.cursor()
            cursor.execute("SELECT * FROM downloads WHERE id = ?", (item_id,))
            return _format_item(cursor.fetchone())

    @staticmethod
    def get_by_id_and_user(item_id: str, user_id: Optional[str] = None) -> Optional[Dict[str, Any]]:
        with get_db() as conn:
            cursor = conn.cursor()
            if user_id:
                cursor.execute("SELECT * FROM downloads WHERE id = ? AND user_id = ?", (item_id, user_id))
            else:
                cursor.execute("SELECT * FROM downloads WHERE id = ?", (item_id,))
            return _format_item(cursor.fetchone())

    @staticmethod
    def get_raw_by_id(item_id: str) -> Optional[Dict[str, Any]]:
        """Returns raw database row without output_path sanitization for internal processing."""
        with get_db() as conn:
            cursor = conn.cursor()
            cursor.execute("SELECT * FROM downloads WHERE id = ?", (item_id,))
            row = cursor.fetchone()
            if not row:
                return None
            d = dict(row)
            try:
                d["logs"] = json.loads(d.get("logs") or "[]")
            except Exception:
                d["logs"] = []
            return d

    @staticmethod
    def get_raw_by_id_and_user(item_id: str, user_id: Optional[str] = None) -> Optional[Dict[str, Any]]:
        with get_db() as conn:
            cursor = conn.cursor()
            if user_id:
                cursor.execute("SELECT * FROM downloads WHERE id = ? AND user_id = ?", (item_id, user_id))
            else:
                cursor.execute("SELECT * FROM downloads WHERE id = ?", (item_id,))
            row = cursor.fetchone()
            if not row:
                return None
            d = dict(row)
            try:
                d["logs"] = json.loads(d.get("logs") or "[]")
            except Exception:
                d["logs"] = []
            return d

    @staticmethod
    def get_all(limit: int = 100, offset: int = 0) -> List[Dict[str, Any]]:
        with get_db() as conn:
            cursor = conn.cursor()
            cursor.execute("SELECT * FROM downloads ORDER BY created_at DESC LIMIT ? OFFSET ?", (limit, offset))
            return [_format_item(r) for r in cursor.fetchall()]

    @staticmethod
    def get_queue(user_id: Optional[str] = None) -> List[Dict[str, Any]]:
        with get_db() as conn:
            cursor = conn.cursor()
            if user_id:
                cursor.execute("""
                    SELECT * FROM downloads
                    WHERE status IN ('queued', 'downloading', 'processing') AND user_id = ?
                    ORDER BY created_at ASC
                """, (user_id,))
            else:
                cursor.execute("""
                    SELECT * FROM downloads
                    WHERE status IN ('queued', 'downloading', 'processing')
                    ORDER BY created_at ASC
                """)
            return [_format_item(r) for r in cursor.fetchall()]

    @staticmethod
    def get_history(user_id: Optional[str] = None, limit: int = 50, offset: int = 0) -> List[Dict[str, Any]]:
        with get_db() as conn:
            cursor = conn.cursor()
            if user_id:
                cursor.execute("""
                    SELECT * FROM downloads
                    WHERE status IN ('completed', 'failed', 'cancelled') AND user_id = ?
                    ORDER BY created_at DESC
                    LIMIT ? OFFSET ?
                """, (user_id, limit, offset))
            else:
                cursor.execute("""
                    SELECT * FROM downloads
                    WHERE status IN ('completed', 'failed', 'cancelled')
                    ORDER BY created_at DESC
                    LIMIT ? OFFSET ?
                """, (limit, offset))
            return [_format_item(r) for r in cursor.fetchall()]

    @staticmethod
    def get_user_storage_used(user_id: str) -> int:
        with get_db() as conn:
            cursor = conn.cursor()
            cursor.execute("SELECT COALESCE(SUM(file_size), 0) FROM downloads WHERE user_id = ? AND status = 'completed'", (user_id,))
            row = cursor.fetchone()
            return int(row[0]) if row and row[0] else 0

    @staticmethod
    def get_user_active_count(user_id: str) -> int:
        with get_db() as conn:
            cursor = conn.cursor()
            cursor.execute("SELECT COUNT(*) FROM downloads WHERE user_id = ? AND status IN ('downloading', 'processing')", (user_id,))
            row = cursor.fetchone()
            return int(row[0]) if row else 0

    @staticmethod
    def get_user_queued_count(user_id: str) -> int:
        with get_db() as conn:
            cursor = conn.cursor()
            cursor.execute("SELECT COUNT(*) FROM downloads WHERE user_id = ? AND status = 'queued'", (user_id,))
            row = cursor.fetchone()
            return int(row[0]) if row else 0

    @staticmethod
    def add_log_and_stage(item_id: str, stage: str, message: str, status: Optional[str] = None):
        now = datetime.now(timezone.utc).isoformat()
        with get_db() as conn:
            cursor = conn.cursor()
            cursor.execute("SELECT logs FROM downloads WHERE id = ?", (item_id,))
            row = cursor.fetchone()
            existing_logs = []
            if row and row["logs"]:
                try:
                    existing_logs = json.loads(row["logs"])
                except Exception:
                    existing_logs = []

            existing_logs.append({
                "timestamp": now,
                "stage": stage,
                "message": message
            })
            new_logs_json = json.dumps(existing_logs)

            if status:
                cursor.execute("""
                    UPDATE downloads
                    SET stage = ?, status = ?, logs = ?
                    WHERE id = ?
                """, (stage, status, new_logs_json, item_id))
            else:
                cursor.execute("""
                    UPDATE downloads
                    SET stage = ?, logs = ?
                    WHERE id = ?
                """, (stage, new_logs_json, item_id))
            conn.commit()

    @staticmethod
    def update_progress(item_id: str, progress_percent: float, speed: str, eta: str,
                        downloaded_size_str: str = "", total_size_str: str = "",
                        stage: Optional[str] = None, status: Optional[str] = None):
        with get_db() as conn:
            cursor = conn.cursor()
            query = """
                UPDATE downloads
                SET progress_percent = ?, speed = ?, eta = ?,
                    downloaded_size_str = ?, total_size_str = ?
            """
            params = [progress_percent, speed, eta, downloaded_size_str, total_size_str]

            if stage:
                query += ", stage = ?"
                params.append(stage)
            if status:
                query += ", status = ?"
                params.append(status)

            query += " WHERE id = ?"
            params.append(item_id)

            cursor.execute(query, tuple(params))
            conn.commit()

    @staticmethod
    def mark_completed(item_id: str, output_path: str, file_size: int):
        now = datetime.now(timezone.utc).isoformat()
        DownloadRepository.add_log_and_stage(item_id, "completed", f"Output file saved successfully: {output_path}", status="completed")
        with get_db() as conn:
            cursor = conn.cursor()
            cursor.execute("""
                UPDATE downloads
                SET status = 'completed', stage = 'completed', progress_percent = 100.0, speed = '', eta = '',
                    output_path = ?, file_size = ?, completed_at = ?
                WHERE id = ?
            """, (output_path, file_size, now, item_id))
            conn.commit()

    @staticmethod
    def mark_failed(item_id: str, error_message: str):
        now = datetime.now(timezone.utc).isoformat()
        DownloadRepository.add_log_and_stage(item_id, "failed", f"Download failed: {error_message}", status="failed")
        with get_db() as conn:
            cursor = conn.cursor()
            cursor.execute("""
                UPDATE downloads
                SET status = 'failed', stage = 'failed', speed = '', eta = '',
                    error_message = ?, completed_at = ?
                WHERE id = ?
            """, (error_message, now, item_id))
            conn.commit()

    @staticmethod
    def mark_cancelled(item_id: str):
        now = datetime.now(timezone.utc).isoformat()
        DownloadRepository.add_log_and_stage(item_id, "cancelled", "Download cancelled by user.", status="cancelled")
        with get_db() as conn:
            cursor = conn.cursor()
            cursor.execute("""
                UPDATE downloads
                SET status = 'cancelled', stage = 'cancelled', speed = '', eta = '',
                    completed_at = ?
                WHERE id = ?
            """, (now, item_id))
            conn.commit()

    @staticmethod
    def reset_status(item_id: str, new_status: str = "queued"):
        now = datetime.now(timezone.utc).isoformat()
        DownloadRepository.add_log_and_stage(item_id, "request_received", "Download re-queued for processing.", status=new_status)
        with get_db() as conn:
            cursor = conn.cursor()
            cursor.execute("""
                UPDATE downloads
                SET status = ?, stage = 'request_received', progress_percent = 0.0, speed = '', eta = '',
                    downloaded_size_str = '', total_size_str = '', error_message = NULL, completed_at = NULL
                WHERE id = ?
            """, (new_status, item_id))
            conn.commit()

    @staticmethod
    def delete(item_id: str) -> bool:
        with get_db() as conn:
            cursor = conn.cursor()
            cursor.execute("DELETE FROM downloads WHERE id = ?", (item_id,))
            conn.commit()
            return cursor.rowcount > 0


class UserRepository:
    """Repository for user account persistence."""

    @staticmethod
    def create(email: str, password_hash: str, role: str = "user", storage_limit_bytes: int = 10737418240) -> Dict[str, Any]:
        user_id = "usr_" + uuid.uuid4().hex[:16]
        now = datetime.now(timezone.utc).isoformat()
        with get_db() as conn:
            cursor = conn.cursor()
            cursor.execute("""
                INSERT INTO users (id, email, password_hash, role, storage_limit_bytes, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
            """, (user_id, email.lower().strip(), password_hash, role, storage_limit_bytes, now, now))
            cursor.execute("""
                INSERT OR IGNORE INTO user_settings (user_id, default_quality, default_mode, default_audio_format)
                VALUES (?, 'best', 'original', 'mp3')
            """, (user_id,))
            conn.commit()
            return UserRepository.get_by_id(user_id)

    @staticmethod
    def get_by_id(user_id: str) -> Optional[Dict[str, Any]]:
        with get_db() as conn:
            cursor = conn.cursor()
            cursor.execute("SELECT id, email, password_hash, role, storage_limit_bytes, created_at, updated_at FROM users WHERE id = ?", (user_id,))
            row = cursor.fetchone()
            return dict(row) if row else None

    @staticmethod
    def get_by_email(email: str) -> Optional[Dict[str, Any]]:
        with get_db() as conn:
            cursor = conn.cursor()
            cursor.execute("SELECT id, email, password_hash, role, storage_limit_bytes, created_at, updated_at FROM users WHERE email = ?", (email.lower().strip(),))
            row = cursor.fetchone()
            return dict(row) if row else None

    @staticmethod
    def get_all(limit: int = 100, offset: int = 0) -> List[Dict[str, Any]]:
        with get_db() as conn:
            cursor = conn.cursor()
            cursor.execute("SELECT id, email, role, storage_limit_bytes, created_at FROM users ORDER BY created_at DESC LIMIT ? OFFSET ?", (limit, offset))
            return [dict(r) for r in cursor.fetchall()]

    @staticmethod
    def update_storage_limit(user_id: str, new_limit_bytes: int):
        with get_db() as conn:
            cursor = conn.cursor()
            cursor.execute("UPDATE users SET storage_limit_bytes = ? WHERE id = ?", (new_limit_bytes, user_id))
            conn.commit()

    @staticmethod
    def count() -> int:
        with get_db() as conn:
            cursor = conn.cursor()
            cursor.execute("SELECT COUNT(*) FROM users")
            row = cursor.fetchone()
            return int(row[0]) if row else 0


class SessionRepository:
    """Repository for user session persistence."""

    @staticmethod
    def create(user_id: str, expires_in_seconds: float = 30 * 86400) -> Tuple[str, float]:
        session_id = secrets.token_urlsafe(32)
        now = time.time()
        expires_at = now + expires_in_seconds
        created_at = datetime.now(timezone.utc).isoformat()
        with get_db() as conn:
            cursor = conn.cursor()
            cursor.execute("""
                INSERT INTO sessions (id, user_id, expires_at, created_at)
                VALUES (?, ?, ?, ?)
            """, (session_id, user_id, expires_at, created_at))
            conn.commit()
            return session_id, expires_at

    @staticmethod
    def get(session_id: str) -> Optional[Dict[str, Any]]:
        if not session_id:
            return None
        now = time.time()
        with get_db() as conn:
            cursor = conn.cursor()
            cursor.execute("SELECT id, user_id, expires_at, created_at FROM sessions WHERE id = ? AND expires_at > ?", (session_id, now))
            row = cursor.fetchone()
            return dict(row) if row else None

    @staticmethod
    def delete(session_id: str) -> bool:
        with get_db() as conn:
            cursor = conn.cursor()
            cursor.execute("DELETE FROM sessions WHERE id = ?", (session_id,))
            conn.commit()
            return cursor.rowcount > 0

    @staticmethod
    def delete_all_for_user(user_id: str) -> bool:
        with get_db() as conn:
            cursor = conn.cursor()
            cursor.execute("DELETE FROM sessions WHERE user_id = ?", (user_id,))
            conn.commit()
            return cursor.rowcount > 0

    @staticmethod
    def cleanup_expired():
        now = time.time()
        with get_db() as conn:
            cursor = conn.cursor()
            cursor.execute("DELETE FROM sessions WHERE expires_at <= ?", (now,))
            conn.commit()


class UserSettingsRepository:
    """Repository for user-specific settings persistence."""

    @staticmethod
    def get(user_id: str) -> Dict[str, Any]:
        with get_db() as conn:
            cursor = conn.cursor()
            cursor.execute("SELECT default_quality, default_mode, default_audio_format FROM user_settings WHERE user_id = ?", (user_id,))
            row = cursor.fetchone()
            if row:
                return dict(row)
            return {"default_quality": "best", "default_mode": "original", "default_audio_format": "mp3"}

    @staticmethod
    def update(user_id: str, updates: Dict[str, Any]) -> Dict[str, Any]:
        current = UserSettingsRepository.get(user_id)
        current.update({k: v for k, v in updates.items() if v is not None})
        with get_db() as conn:
            cursor = conn.cursor()
            cursor.execute("""
                INSERT INTO user_settings (user_id, default_quality, default_mode, default_audio_format)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(user_id) DO UPDATE SET
                    default_quality = excluded.default_quality,
                    default_mode = excluded.default_mode,
                    default_audio_format = excluded.default_audio_format
            """, (user_id, current["default_quality"], current["default_mode"], current["default_audio_format"]))
            conn.commit()
            return current


init_db()
