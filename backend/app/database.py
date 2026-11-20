"""
Database models and operations using SQLite for download management.
"""
import json
import sqlite3
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import List, Optional, Dict, Any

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

        cursor.execute("CREATE INDEX IF NOT EXISTS idx_status ON downloads(status)")
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_created_at ON downloads(created_at DESC)")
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
    return d


class DownloadRepository:
    """Repository for download persistence."""

    @staticmethod
    def create(url: str, title: Optional[str], uploader: Optional[str],
               duration: Optional[int], thumbnail: Optional[str],
               selected_quality: str, download_mode: str,
               audio_format: str = "mp3") -> Dict[str, Any]:
        item_id = str(uuid.uuid4())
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
                    total_bytes, downloaded_bytes, logs, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', 'request_received', 0.0, '', '', '', '', 0, 0, ?, ?)
            """, (
                item_id, url, title, uploader, duration, thumbnail,
                selected_quality, download_mode, audio_format,
                json.dumps(initial_log), now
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
    def get_all(limit: int = 100, offset: int = 0) -> List[Dict[str, Any]]:
        with get_db() as conn:
            cursor = conn.cursor()
            cursor.execute("SELECT * FROM downloads ORDER BY created_at DESC LIMIT ? OFFSET ?", (limit, offset))
            return [_format_item(r) for r in cursor.fetchall()]

    @staticmethod
    def get_queue() -> List[Dict[str, Any]]:
        with get_db() as conn:
            cursor = conn.cursor()
            cursor.execute("""
                SELECT * FROM downloads
                WHERE status IN ('queued', 'downloading', 'processing')
                ORDER BY created_at ASC
            """)
            return [_format_item(r) for r in cursor.fetchall()]

    @staticmethod
    def get_history(limit: int = 50, offset: int = 0) -> List[Dict[str, Any]]:
        with get_db() as conn:
            cursor = conn.cursor()
            cursor.execute("""
                SELECT * FROM downloads
                WHERE status IN ('completed', 'failed', 'cancelled')
                ORDER BY created_at DESC
                LIMIT ? OFFSET ?
            """, (limit, offset))
            return [_format_item(r) for r in cursor.fetchall()]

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


init_db()
