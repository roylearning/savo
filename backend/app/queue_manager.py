"""
Asynchronous queue manager for coordinating background downloads,
concurrency control, stage transitions, and WebSocket event broadcasting.
"""
import re
import time
import asyncio
import logging
from typing import Dict, Set, Any, Optional
from datetime import datetime, timezone
from fastapi import WebSocket

from .config import settings_manager
from .database import DownloadRepository, SessionRepository
from .engine import engine_service

logger = logging.getLogger("queue_manager")


class QueueManager:
    def __init__(self):
        self._active_tasks: Dict[str, asyncio.Task] = {}
        self._ws_clients: Set[WebSocket] = set()
        self._worker_task: Optional[asyncio.Task] = None
        self._running = False
        self._wake_event = asyncio.Event()

    def notify(self):
        """Signals the worker loop to process queue immediately."""
        self._wake_event.set()

    async def start(self):
        if self._running:
            return
        self._running = True

        # 1. Stale Job Recovery on startup: reconcile interrupted jobs
        try:
            queue_items = DownloadRepository.get_queue()
            for it in queue_items:
                if it["status"] in ["downloading", "processing"]:
                    logger.warning(f"Recovering interrupted job {it['id']} ('{it.get('title')}') -> marking as failed (interrupted by server restart)")
                    DownloadRepository.mark_failed(it["id"], "Interrupted by server restart or shutdown")
        except Exception as e:
            logger.error(f"Error during startup queue recovery: {e}")

        # 2. Cleanup expired sessions
        try:
            SessionRepository.cleanup_expired()
        except Exception as e:
            logger.error(f"Error cleaning up expired sessions: {e}")

        self._worker_task = asyncio.create_task(self._worker_loop())
        logger.info("QueueManager background worker started.")

    async def stop(self):
        self._running = False
        if self._worker_task:
            self._worker_task.cancel()
        for task in self._active_tasks.values():
            task.cancel()
        self._active_tasks.clear()
        for ws in list(self._ws_clients):
            try:
                await ws.close(code=1001, reason="Server shutting down")
            except Exception:
                pass
        self._ws_clients.clear()

    async def register_ws(self, ws: WebSocket):
        await ws.accept()
        self._ws_clients.add(ws)

    def unregister_ws(self, ws: WebSocket):
        self._ws_clients.discard(ws)

    async def broadcast(self, event_type: str, data: Any):
        if not self._ws_clients:
            return
        dead = []
        payload = {"type": event_type, "data": data}
        for ws in self._ws_clients:
            try:
                await ws.send_json(payload)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self._ws_clients.discard(ws)

    async def _worker_loop(self):
        while self._running:
            try:
                settings = settings_manager.get_all()
                max_concurrent = settings.get("max_concurrent_downloads", 2)

                finished = [d_id for d_id, t in self._active_tasks.items() if t.done()]
                for d_id in finished:
                    self._active_tasks.pop(d_id, None)

                if len(self._active_tasks) < max_concurrent:
                    queue = DownloadRepository.get_queue()
                    queued_items = [item for item in queue if item["status"] == "queued"]

                    for item in queued_items:
                        if len(self._active_tasks) >= max_concurrent:
                            break
                        item_id = item["id"]
                        if item_id not in self._active_tasks:
                            task = asyncio.create_task(self._process_download(item))
                            self._active_tasks[item_id] = task

            except Exception as e:
                logger.error(f"Error in queue worker loop: {e}")

            # Event-driven sleep: wake up immediately when notify() is called,
            # or wake up at least once every 5.0s as a fallback sweep
            try:
                self._wake_event.clear()
                await asyncio.wait_for(self._wake_event.wait(), timeout=5.0)
            except asyncio.TimeoutError:
                pass

    async def _process_download(self, item: Dict[str, Any]):
        item_id = item["id"]
        url = item["url"]
        quality = item["selected_quality"]
        mode = item["download_mode"]
        audio_fmt = item.get("audio_format", "mp3")

        last_db_write = 0.0

        def on_progress(pct: float, speed: str, eta: str, dl_str: str, total_str: str):
            nonlocal last_db_write
            now = time.time()
            # Throttle database write to ~1/sec (or on completion/milestones) to prevent disk thrashing
            if (now - last_db_write >= 1.0) or pct >= 100.0 or pct <= 0.0:
                last_db_write = now
                DownloadRepository.update_progress(
                    item_id=item_id,
                    progress_percent=pct,
                    speed=speed,
                    eta=eta,
                    downloaded_size_str=dl_str,
                    total_size_str=total_str,
                    status="downloading"
                )
            # WebSocket broadcasts remain instantaneous for smooth UI updates
            asyncio.create_task(self.broadcast("download_progress", {
                "id": item_id,
                "progress_percent": pct,
                "speed": speed,
                "eta": eta,
                "downloaded_size_str": dl_str,
                "total_size_str": total_str,
                "status": "downloading"
            }))

        def on_stage(stage_name: str, message: str):
            DownloadRepository.add_log_and_stage(item_id, stage_name, message, status="downloading")
            now_iso = datetime.now(timezone.utc).isoformat()
            asyncio.create_task(self.broadcast("download_stage", {
                "id": item_id,
                "stage": stage_name,
                "status": "downloading",
                "log": {
                    "timestamp": now_iso,
                    "stage": stage_name,
                    "message": message
                }
            }))

        try:
            on_stage("preparing", "Worker picked up task from queue. Preparing yt-dlp execution...")
            if mode in ["clip", "clip_stream_copy", "clip_frame_accurate", "clip_audio"]:
                # Clip cutting operation (video or audio-only)
                media_type = "audio" if mode == "clip_audio" else "video"
                cut_mode = "stream_copy" if mode == "clip_stream_copy" else "frame_accurate"
                export_mode = "original"
                if media_type == "audio":
                    out_fmt = audio_fmt if audio_fmt in ["mp3", "m4a", "wav", "flac"] else "mp3"
                else:
                    out_fmt = audio_fmt if audio_fmt in ["mp4", "webm", "mkv"] else "mp4"
                # Parse start/end from title or logs
                clip_start = "00:00:00"
                clip_end = "00:00:30"
                # Check title format: e.g. "Title [00:00:15 - 00:01:00]"
                title_str = item.get("title", "")
                m_title = re.search(r"\[(\d{2}:\d{2}:\d{2})\s*-\s*(\d{2}:\d{2}:\d{2})\]", title_str)
                if m_title:
                    clip_start = m_title.group(1)
                    clip_end = m_title.group(2)

                raw_item = DownloadRepository.get_raw_by_id(item_id)
                logs = raw_item.get("logs", []) if raw_item else []
                for entry in logs:
                    if entry.get("stage") == "clip_parameters":
                        msg = entry.get("message", "")
                        m_sec = re.search(r"Clip section:\s*(\S+)\s*to\s*(\S+)\s*\(([^)]+)\)", msg)
                        if m_sec:
                            clip_start = m_sec.group(1).strip()
                            clip_end = m_sec.group(2).strip()
                            params = [p.strip() for p in m_sec.group(3).split(",")]
                            if len(params) >= 4:
                                cut_mode = params[0]
                                export_mode = params[1]
                                out_fmt = params[2]
                                media_type = params[3]
                            elif len(params) >= 3:
                                cut_mode = params[0]
                                export_mode = params[1]
                                out_fmt = params[2]
                            elif len(params) == 2:
                                cut_mode = params[0]
                                export_mode = "original"
                                out_fmt = params[1]
                        break

                output_path, file_size = await engine_service.execute_clip(
                    download_id=item_id,
                    url=url,
                    start_time=clip_start,
                    end_time=clip_end,
                    cut_mode=cut_mode,
                    export_mode=export_mode,
                    output_format=out_fmt,
                    selected_quality=quality,
                    media_type=media_type,
                    on_progress=on_progress,
                    on_stage=on_stage
                )
            else:
                video_fmt = audio_fmt if audio_fmt in ["mp4", "mkv", "webm"] else "mp4"
                output_path, file_size = await engine_service.execute_download(
                    download_id=item_id,
                    url=url,
                    selected_quality=quality,
                    download_mode=mode,
                    audio_format=audio_fmt,
                    on_progress=on_progress,
                    on_stage=on_stage,
                    video_format=video_fmt
                )
            DownloadRepository.mark_completed(item_id, output_path, file_size)
            await self.broadcast("download_completed", {
                "id": item_id,
                "output_path": output_path,
                "file_size": file_size,
                "stage": "completed",
                "status": "completed"
            })
        except asyncio.CancelledError:
            DownloadRepository.mark_cancelled(item_id)
            await self.broadcast("download_cancelled", {"id": item_id, "status": "cancelled", "stage": "cancelled"})
        except Exception as e:
            err_msg = str(e)
            if "cancelled" in err_msg.lower():
                DownloadRepository.mark_cancelled(item_id)
                await self.broadcast("download_cancelled", {"id": item_id, "status": "cancelled", "stage": "cancelled"})
            else:
                DownloadRepository.mark_failed(item_id, err_msg)
                await self.broadcast("download_failed", {
                    "id": item_id,
                    "error": err_msg,
                    "error_message": err_msg,
                    "status": "failed",
                    "stage": "failed"
                })

    async def cancel(self, download_id: str) -> bool:
        engine_service.cancel_download(download_id)
        task = self._active_tasks.pop(download_id, None)
        if task:
            task.cancel()
        DownloadRepository.mark_cancelled(download_id)
        await self.broadcast("download_cancelled", {"id": download_id, "status": "cancelled", "stage": "cancelled"})
        self.notify()
        return True

    async def retry(self, download_id: str) -> bool:
        item = DownloadRepository.get_by_id(download_id)
        if not item:
            return False
        DownloadRepository.reset_status(download_id, "queued")
        await self.broadcast("download_status", {"id": download_id, "status": "queued", "stage": "request_received"})
        self.notify()
        return True


queue_manager = QueueManager()
