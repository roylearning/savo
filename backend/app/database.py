"""
Database models and operations using SQLite for download management.
"""
import json
import sqlite3
import uuid
import secrets
import time
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import List, Optional, Dict, Any, Tuple

from .config import DB_PATH


@contextmanager
def get_db():
    conn = sqlite3.connect(DB_PATH, check_same_thread=False, timeout=10.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA synchronous=NORMAL;")
    conn.execute("PRAGMA busy_timeout=5000;")
    try:
        yield conn
    finally:
        conn.close()


def init_db():
    with get_db() as conn:
        cursor = conn.cursor()
        cursor.execute("PRAGMA journal_mode=WAL;")
        cursor.execute("PRAGMA synchronous=NORMAL;")
        cursor.execute("PRAGMA busy_timeout=5000;")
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

        # Additive Google OIDC migration on existing users table (zero data loss)
        cursor.execute("PRAGMA table_info(users)")
        user_cols = [row["name"] for row in cursor.fetchall()]
        if "google_sub" not in user_cols:
            cursor.execute("ALTER TABLE users ADD COLUMN google_sub TEXT")
        if "display_name" not in user_cols:
            cursor.execute("ALTER TABLE users ADD COLUMN display_name TEXT")
        if "avatar_url" not in user_cols:
            cursor.execute("ALTER TABLE users ADD COLUMN avatar_url TEXT")
        if "auth_provider" not in user_cols:
            cursor.execute("ALTER TABLE users ADD COLUMN auth_provider TEXT DEFAULT 'local'")
        cursor.execute(
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google_sub ON users(google_sub) WHERE google_sub IS NOT NULL"
        )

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

        cursor.execute("""
            CREATE TABLE IF NOT EXISTS google_drive_accounts (
                user_id TEXT PRIMARY KEY,
                google_email TEXT,
                google_name TEXT,
                encrypted_tokens TEXT NOT NULL,
                last_folder_id TEXT DEFAULT 'root',
                last_folder_name TEXT DEFAULT 'My Drive',
                connected_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
            )
        """)

        cursor.execute("""
            CREATE TABLE IF NOT EXISTS google_drive_uploads (
                id TEXT PRIMARY KEY,
                download_id TEXT NOT NULL,
                user_id TEXT NOT NULL,
                folder_id TEXT NOT NULL,
                folder_name TEXT DEFAULT 'My Drive',
                filename TEXT NOT NULL,
                file_size INTEGER DEFAULT 0,
                uploaded_bytes INTEGER DEFAULT 0,
                progress_percent REAL DEFAULT 0.0,
                status TEXT NOT NULL,
                drive_file_id TEXT,
                drive_web_link TEXT,
                metadata_verified INTEGER DEFAULT 0,
                verified_size INTEGER DEFAULT 0,
                mime_type TEXT,
                processing_status TEXT DEFAULT 'not_applicable',
                drive_session_uri TEXT,
                error_message TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
            )
        """)
        cursor.execute("PRAGMA table_info(google_drive_uploads)")
        gd_cols = [row["name"] for row in cursor.fetchall()]
        if "metadata_verified" not in gd_cols:
            cursor.execute("ALTER TABLE google_drive_uploads ADD COLUMN metadata_verified INTEGER DEFAULT 0")
        if "verified_size" not in gd_cols:
            cursor.execute("ALTER TABLE google_drive_uploads ADD COLUMN verified_size INTEGER DEFAULT 0")
        if "mime_type" not in gd_cols:
            cursor.execute("ALTER TABLE google_drive_uploads ADD COLUMN mime_type TEXT")
        if "processing_status" not in gd_cols:
            cursor.execute("ALTER TABLE google_drive_uploads ADD COLUMN processing_status TEXT DEFAULT 'not_applicable'")
        if "drive_session_uri" not in gd_cols:
            cursor.execute("ALTER TABLE google_drive_uploads ADD COLUMN drive_session_uri TEXT")
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_gdrive_uploads_user ON google_drive_uploads(user_id, created_at DESC)")
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_gdrive_uploads_dl ON google_drive_uploads(download_id)")
        conn.commit()


def classify_download_item(d: Dict[str, Any]) -> str:
    """
    Classifies a download record into one of three distinct categories:
    - 'clips': Clip Cutter video clips (Original and Universal cut modes)
    - 'audio': Audio-only downloads & Audio-only clip extracts (MP3, M4A, WAV, etc.)
    - 'videos': Full Video downloads (Analyzer & Download complete releases)
    """
    mode = (d.get("download_mode") or "").lower()
    quality = (d.get("selected_quality") or "").lower()
    path = (d.get("output_path") or "").lower().replace("\\", "/")
    title = (d.get("title") or "").lower()

    # 1. Audio Downloads (including Audio-Only Clip Cutter exports)
    if (
        mode in ("audio", "clip_audio")
        or quality == "audio"
        or "/audio/" in path
        or path.endswith((".mp3", ".m4a", ".wav", ".flac", ".opus", ".aac"))
    ):
        return "audio"

    # 2. Clip Cutter (Video Clips)
    if mode.startswith("clip") or "/clips/" in path or "[clip-" in path or "[clip-" in title or "clip [" in title:
        return "clips"

    # 3. Full Video Downloads
    return "videos"


def _format_item(row: Optional[sqlite3.Row]) -> Optional[Dict[str, Any]]:
    if not row:
        return None
    d = dict(row)
    # Parse logs JSON
    try:
        d["logs"] = json.loads(d.get("logs") or "[]")
    except Exception:
        d["logs"] = []

    # Assign category based on reliable metadata
    d["category"] = classify_download_item(d)

    # Check if physical output file exists on disk
    raw_path = d.get("output_path")
    if raw_path and d.get("status") == "completed":
        try:
            d["file_exists"] = Path(raw_path).resolve().is_file()
        except Exception:
            d["file_exists"] = False
    else:
        d["file_exists"] = False

    # Sanitize output_path to prevent revealing server internal filesystem paths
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
    def get_history(user_id: Optional[str] = None, limit: int = 50, offset: int = 0, category: Optional[str] = None) -> List[Dict[str, Any]]:
        with get_db() as conn:
            cursor = conn.cursor()
            query = "SELECT * FROM downloads WHERE status IN ('completed', 'failed', 'cancelled')"
            params: list = []

            if user_id:
                query += " AND user_id = ?"
                params.append(user_id)

            if category:
                cat = category.lower().strip()
                if cat == 'clips':
                    query += (
                        " AND COALESCE(download_mode, '') != 'clip_audio'"
                        " AND COALESCE(selected_quality, '') != 'audio'"
                        " AND COALESCE(output_path, '') NOT LIKE '%/Audio/%'"
                        " AND COALESCE(output_path, '') NOT LIKE '%\\Audio\\%'"
                        " AND COALESCE(output_path, '') NOT LIKE '%.mp3'"
                        " AND COALESCE(output_path, '') NOT LIKE '%.m4a'"
                        " AND COALESCE(output_path, '') NOT LIKE '%.wav'"
                        " AND (COALESCE(download_mode, '') LIKE 'clip%' OR COALESCE(output_path, '') LIKE '%Clips%' OR COALESCE(output_path, '') LIKE '%[clip-%' OR COALESCE(title, '') LIKE '%[clip-%' OR COALESCE(title, '') LIKE '%clip [%')"
                    )
                elif cat == 'audio':
                    query += " AND (COALESCE(download_mode, '') IN ('audio', 'clip_audio') OR COALESCE(selected_quality, '') = 'audio' OR COALESCE(output_path, '') LIKE '%/Audio/%' OR COALESCE(output_path, '') LIKE '%\\Audio\\%' OR COALESCE(output_path, '') LIKE '%.mp3' OR COALESCE(output_path, '') LIKE '%.m4a' OR COALESCE(output_path, '') LIKE '%.wav' OR COALESCE(output_path, '') LIKE '%.flac' OR COALESCE(output_path, '') LIKE '%.opus' OR COALESCE(output_path, '') LIKE '%.aac')"
                elif cat == 'videos':
                    query += " AND (COALESCE(download_mode, '') NOT LIKE 'clip%' AND COALESCE(output_path, '') NOT LIKE '%Clips%' AND COALESCE(output_path, '') NOT LIKE '%[clip-%' AND COALESCE(title, '') NOT LIKE '%[clip-%' AND COALESCE(title, '') NOT LIKE '%clip [%' AND COALESCE(download_mode, '') != 'audio' AND COALESCE(selected_quality, '') != 'audio' AND COALESCE(output_path, '') NOT LIKE '%/Audio/%' AND COALESCE(output_path, '') NOT LIKE '%\\Audio\\%' AND COALESCE(output_path, '') NOT LIKE '%.mp3' AND COALESCE(output_path, '') NOT LIKE '%.m4a' AND COALESCE(output_path, '') NOT LIKE '%.wav' AND COALESCE(output_path, '') NOT LIKE '%.flac' AND COALESCE(output_path, '') NOT LIKE '%.opus' AND COALESCE(output_path, '') NOT LIKE '%.aac')"

            query += " ORDER BY created_at DESC LIMIT ? OFFSET ?"
            params.extend([limit, offset])

            cursor.execute(query, tuple(params))
            items = [_format_item(r) for r in cursor.fetchall()]
            if category:
                items = [item for item in items if item.get("category") == category.lower().strip()]
            return items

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

    @staticmethod
    def clear_history(user_id: Optional[str] = None) -> int:
        with get_db() as conn:
            cursor = conn.cursor()
            if user_id:
                cursor.execute(
                    "DELETE FROM downloads WHERE user_id = ? AND status IN ('completed', 'failed', 'cancelled')",
                    (user_id,)
                )
            else:
                cursor.execute(
                    "DELETE FROM downloads WHERE status IN ('completed', 'failed', 'cancelled')"
                )
            conn.commit()
            return cursor.rowcount


class UserRepository:
    """Repository for user account persistence."""

    @staticmethod
    def create(
        email: str,
        password_hash: str,
        role: str = "user",
        storage_limit_bytes: int = 10737418240,
        google_sub: Optional[str] = None,
        display_name: Optional[str] = None,
        avatar_url: Optional[str] = None,
        auth_provider: str = "local",
    ) -> Dict[str, Any]:
        user_id = "usr_" + uuid.uuid4().hex[:16]
        now = datetime.now(timezone.utc).isoformat()
        with get_db() as conn:
            cursor = conn.cursor()
            cursor.execute("""
                INSERT INTO users (
                    id, email, password_hash, role, storage_limit_bytes,
                    google_sub, display_name, avatar_url, auth_provider,
                    created_at, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """, (
                user_id, email.lower().strip(), password_hash, role, storage_limit_bytes,
                google_sub, display_name, avatar_url, auth_provider, now, now
            ))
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
            cursor.execute("""
                SELECT id, email, password_hash, role, storage_limit_bytes,
                       google_sub, display_name, avatar_url, auth_provider,
                       created_at, updated_at
                FROM users WHERE id = ?
            """, (user_id,))
            row = cursor.fetchone()
            return dict(row) if row else None

    @staticmethod
    def get_by_email(email: str) -> Optional[Dict[str, Any]]:
        with get_db() as conn:
            cursor = conn.cursor()
            cursor.execute("""
                SELECT id, email, password_hash, role, storage_limit_bytes,
                       google_sub, display_name, avatar_url, auth_provider,
                       created_at, updated_at
                FROM users WHERE email = ?
            """, (email.lower().strip(),))
            row = cursor.fetchone()
            return dict(row) if row else None

    @staticmethod
    def get_by_google_sub(google_sub: str) -> Optional[Dict[str, Any]]:
        if not google_sub:
            return None
        with get_db() as conn:
            cursor = conn.cursor()
            cursor.execute("""
                SELECT id, email, password_hash, role, storage_limit_bytes,
                       google_sub, display_name, avatar_url, auth_provider,
                       created_at, updated_at
                FROM users WHERE google_sub = ?
            """, (google_sub.strip(),))
            row = cursor.fetchone()
            return dict(row) if row else None

    @staticmethod
    def link_google_account(
        user_id: str,
        google_sub: str,
        display_name: Optional[str] = None,
        avatar_url: Optional[str] = None,
    ) -> Optional[Dict[str, Any]]:
        now = datetime.now(timezone.utc).isoformat()
        with get_db() as conn:
            cursor = conn.cursor()
            cursor.execute("""
                UPDATE users
                SET google_sub = ?,
                    display_name = COALESCE(?, display_name),
                    avatar_url = COALESCE(?, avatar_url),
                    updated_at = ?
                WHERE id = ?
            """, (google_sub.strip(), display_name, avatar_url, now, user_id))
            conn.commit()
        return UserRepository.get_by_id(user_id)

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


class GoogleDriveRepository:
    """Repository for per-user Google Drive OAuth account credentials and resumable upload tracking."""

    @staticmethod
    def get_account(user_id: str) -> Optional[Dict[str, Any]]:
        with get_db() as conn:
            cursor = conn.cursor()
            cursor.execute("""
                SELECT user_id, google_email, google_name, encrypted_tokens,
                       last_folder_id, last_folder_name, connected_at, updated_at
                FROM google_drive_accounts WHERE user_id = ?
            """, (user_id,))
            row = cursor.fetchone()
            return dict(row) if row else None

    @staticmethod
    def save_account(
        user_id: str,
        google_email: Optional[str],
        google_name: Optional[str],
        encrypted_tokens: str,
        last_folder_id: str = "root",
        last_folder_name: str = "My Drive",
    ):
        now = datetime.now(timezone.utc).isoformat()
        with get_db() as conn:
            cursor = conn.cursor()
            cursor.execute("""
                INSERT INTO google_drive_accounts (
                    user_id, google_email, google_name, encrypted_tokens,
                    last_folder_id, last_folder_name, connected_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(user_id) DO UPDATE SET
                    google_email = excluded.google_email,
                    google_name = excluded.google_name,
                    encrypted_tokens = excluded.encrypted_tokens,
                    updated_at = excluded.updated_at
            """, (user_id, google_email, google_name, encrypted_tokens, last_folder_id, last_folder_name, now, now))
            conn.commit()

    @staticmethod
    def update_tokens(user_id: str, encrypted_tokens: str):
        now = datetime.now(timezone.utc).isoformat()
        with get_db() as conn:
            cursor = conn.cursor()
            cursor.execute(
                "UPDATE google_drive_accounts SET encrypted_tokens = ?, updated_at = ? WHERE user_id = ?",
                (encrypted_tokens, now, user_id),
            )
            conn.commit()

    @staticmethod
    def update_last_folder(user_id: str, folder_id: str, folder_name: str):
        now = datetime.now(timezone.utc).isoformat()
        with get_db() as conn:
            cursor = conn.cursor()
            cursor.execute(
                "UPDATE google_drive_accounts SET last_folder_id = ?, last_folder_name = ?, updated_at = ? WHERE user_id = ?",
                (folder_id or "root", folder_name or "My Drive", now, user_id),
            )
            conn.commit()

    @staticmethod
    def delete_account(user_id: str) -> bool:
        with get_db() as conn:
            cursor = conn.cursor()
            cursor.execute("DELETE FROM google_drive_accounts WHERE user_id = ?", (user_id,))
            conn.commit()
            return cursor.rowcount > 0

    @staticmethod
    def create_upload(
        download_id: str,
        user_id: str,
        folder_id: str,
        folder_name: str,
        filename: str,
        file_size: int,
    ) -> Dict[str, Any]:
        upload_id = "gd_" + uuid.uuid4().hex[:16]
        now = datetime.now(timezone.utc).isoformat()
        with get_db() as conn:
            cursor = conn.cursor()
            cursor.execute("""
                INSERT INTO google_drive_uploads (
                    id, download_id, user_id, folder_id, folder_name, filename,
                    file_size, uploaded_bytes, progress_percent, status,
                    created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0.0, 'queued', ?, ?)
            """, (upload_id, download_id, user_id, folder_id, folder_name, filename, file_size, now, now))
            conn.commit()
        return GoogleDriveRepository.get_upload(upload_id)

    @staticmethod
    def get_upload(upload_id: str) -> Optional[Dict[str, Any]]:
        with get_db() as conn:
            cursor = conn.cursor()
            cursor.execute("SELECT * FROM google_drive_uploads WHERE id = ?", (upload_id,))
            row = cursor.fetchone()
            return dict(row) if row else None

    @staticmethod
    def get_active_for_download(download_id: str, user_id: str) -> Optional[Dict[str, Any]]:
        with get_db() as conn:
            cursor = conn.cursor()
            cursor.execute("""
                SELECT * FROM google_drive_uploads
                WHERE download_id = ? AND user_id = ? AND status IN ('queued', 'uploading')
                ORDER BY created_at DESC LIMIT 1
            """, (download_id, user_id))
            row = cursor.fetchone()
            return dict(row) if row else None

    @staticmethod
    def update_session_uri(upload_id: str, session_uri: Optional[str]):
        now = datetime.now(timezone.utc).isoformat()
        with get_db() as conn:
            cursor = conn.cursor()
            cursor.execute("""
                UPDATE google_drive_uploads
                SET drive_session_uri = ?, updated_at = ?
                WHERE id = ?
            """, (session_uri, now, upload_id))
            conn.commit()

    @staticmethod
    def update_upload_progress(upload_id: str, uploaded_bytes: int, progress_percent: float, status: str = "uploading"):
        now = datetime.now(timezone.utc).isoformat()
        with get_db() as conn:
            cursor = conn.cursor()
            cursor.execute("""
                UPDATE google_drive_uploads
                SET uploaded_bytes = ?, progress_percent = ?, status = ?, updated_at = ?
                WHERE id = ?
            """, (int(uploaded_bytes), float(progress_percent), status, now, upload_id))
            conn.commit()

    @staticmethod
    def mark_upload_completed(
        upload_id: str,
        drive_file_id: str,
        drive_web_link: str,
        file_size: int,
        metadata_verified: bool = False,
        verified_size: Optional[int] = None,
        mime_type: Optional[str] = None,
        processing_status: str = "not_applicable",
    ):
        now = datetime.now(timezone.utc).isoformat()
        vsize = int(verified_size if verified_size is not None else file_size)
        with get_db() as conn:
            cursor = conn.cursor()
            cursor.execute("""
                UPDATE google_drive_uploads
                SET status = 'completed', progress_percent = 100.0,
                    uploaded_bytes = ?, drive_file_id = ?, drive_web_link = ?,
                    metadata_verified = ?, verified_size = ?, mime_type = ?, processing_status = ?,
                    drive_session_uri = NULL, error_message = NULL, updated_at = ?
                WHERE id = ?
            """, (
                int(file_size),
                drive_file_id,
                drive_web_link,
                1 if metadata_verified else 0,
                vsize,
                mime_type,
                processing_status or "not_applicable",
                now,
                upload_id,
            ))
            conn.commit()

    @staticmethod
    def update_upload_verification(
        upload_id: str,
        metadata_verified: bool,
        verified_size: int,
        mime_type: Optional[str],
        processing_status: str,
        drive_web_link: Optional[str] = None,
    ):
        now = datetime.now(timezone.utc).isoformat()
        with get_db() as conn:
            cursor = conn.cursor()
            if drive_web_link:
                cursor.execute("""
                    UPDATE google_drive_uploads
                    SET metadata_verified = ?, verified_size = ?, mime_type = ?,
                        processing_status = ?, drive_web_link = ?, updated_at = ?
                    WHERE id = ?
                """, (1 if metadata_verified else 0, int(verified_size), mime_type, processing_status, drive_web_link, now, upload_id))
            else:
                cursor.execute("""
                    UPDATE google_drive_uploads
                    SET metadata_verified = ?, verified_size = ?, mime_type = ?,
                        processing_status = ?, updated_at = ?
                    WHERE id = ?
                """, (1 if metadata_verified else 0, int(verified_size), mime_type, processing_status, now, upload_id))
            conn.commit()

    @staticmethod
    def mark_upload_failed(upload_id: str, error_message: str):
        now = datetime.now(timezone.utc).isoformat()
        with get_db() as conn:
            cursor = conn.cursor()
            cursor.execute("""
                UPDATE google_drive_uploads
                SET status = 'failed', error_message = ?, updated_at = ?
                WHERE id = ?
            """, (error_message, now, upload_id))
            conn.commit()

    @staticmethod
    def mark_upload_cancelled(upload_id: str):
        now = datetime.now(timezone.utc).isoformat()
        with get_db() as conn:
            cursor = conn.cursor()
            cursor.execute("""
                UPDATE google_drive_uploads
                SET status = 'cancelled', error_message = 'Upload cancelled by user', updated_at = ?
                WHERE id = ?
            """, (now, upload_id))
            conn.commit()

    @staticmethod
    def list_user_uploads(user_id: Optional[str], limit: int = 100) -> List[Dict[str, Any]]:
        with get_db() as conn:
            cursor = conn.cursor()
            if user_id:
                cursor.execute("""
                    SELECT * FROM google_drive_uploads
                    WHERE user_id = ?
                    ORDER BY created_at DESC LIMIT ?
                """, (user_id, limit))
            else:
                cursor.execute("SELECT * FROM google_drive_uploads ORDER BY created_at DESC LIMIT ?", (limit,))
            return [dict(r) for r in cursor.fetchall()]

    @staticmethod
    def recover_interrupted_uploads():
        now = datetime.now(timezone.utc).isoformat()
        with get_db() as conn:
            cursor = conn.cursor()
            cursor.execute("""
                UPDATE google_drive_uploads
                SET status = 'failed', error_message = 'Upload interrupted by server restart. Click Retry to upload again.', updated_at = ?
                WHERE status IN ('queued', 'uploading')
            """, (now,))
            conn.commit()


init_db()
