"""
SAVO — Clip Cutter Router.
Handles clip preview estimation, time validation, and clip job dispatch.
"""
import os
import re
import threading
import subprocess
from pathlib import Path
from typing import Dict, Any, Tuple, Optional, Iterator
from fastapi import APIRouter, HTTPException, Depends, Header, Query, Request
from fastapi.responses import FileResponse, Response, StreamingResponse

from ..schemas import ClipCreateRequest, ClipEstimateResponse, DownloadItemResponse
from ..database import DownloadRepository, UserRepository
from ..queue_manager import queue_manager
from ..config import settings_manager
from ..engine import (
    resolve_ffmpeg_path,
    probe_media_metadata,
    get_optimal_ffmpeg_threads,
    get_subprocess_creationflags,
    WinJobObject,
)
from ..auth import require_current_user, get_current_user
from ..security import (
    check_rate_limit,
    is_safe_public_url,
    extract_credential,
    verify_api_key,
    verify_token,
    SAVO_MAX_QUEUE_ITEMS,
    SAVO_MAX_CLIP_DURATION_SECONDS
)

router = APIRouter(prefix="/api/clips", tags=["clips"])

_VIDEO_EXTS = {".mp4", ".mkv", ".webm", ".mov"}
_preview_locks: Dict[str, threading.Lock] = {}
_preview_locks_guard = threading.Lock()
_RANGE_RE = re.compile(r"^bytes=(\d*)-(\d*)$")


def _get_lock(key: str) -> threading.Lock:
    with _preview_locks_guard:
        lock = _preview_locks.get(key)
        if lock is None:
            lock = threading.Lock()
            _preview_locks[key] = lock
        return lock


def _sanitize_cache_id(raw_id: str) -> str:
    clean = re.sub(r"[^a-zA-Z0-9_-]", "", str(raw_id or ""))
    if not clean:
        raise HTTPException(status_code=400, detail="Invalid download ID.")
    return clean


def _get_preview_cache_dir(download_dir: Path) -> Path:
    cache_dir = (download_dir / ".preview_cache").resolve()
    if download_dir.resolve() not in cache_dir.parents:
        raise HTTPException(status_code=403, detail="Invalid preview cache path.")
    cache_dir.mkdir(parents=True, exist_ok=True)
    return cache_dir


def _extract_yt_id(url: str) -> Optional[str]:
    m = re.search(r"(?:v=|youtu\.be/|shorts/|embed/|live/)([a-zA-Z0-9_-]{11})", url or "")
    return m.group(1) if m else None


def _is_browser_compatible_video(meta: Dict[str, Any], ext: str) -> bool:
    ext_l = (ext or "").lower()
    vcodec = (meta.get("vcodec") or "").lower()
    acodec = (meta.get("acodec") or "").lower()
    if ext_l == ".mp4":
        v_ok = vcodec in {"h264", "avc1", "av1", "vp9"}
        a_ok = acodec in {"aac", "mp3", "opus", "none", ""}
        return v_ok and a_ok
    if ext_l == ".webm":
        v_ok = vcodec in {"vp8", "vp9", "av1"}
        a_ok = acodec in {"opus", "vorbis", "none", ""}
        return v_ok and a_ok
    return False


def _resolve_authorized_video(
    download_id: str,
    user: Optional[Dict[str, Any]],
    x_savo_api_key: Optional[str],
    authorization: Optional[str],
    api_key: Optional[str],
    token: Optional[str],
) -> Tuple[Dict[str, Any], Path, Path]:
    """Verify ownership/token and ensure resolved path resides strictly inside download_dir."""
    raw_item = DownloadRepository.get_raw_by_id(download_id)
    if not raw_item:
        raise HTTPException(status_code=404, detail="Media item not found.")

    cred = extract_credential(x_savo_api_key, authorization, api_key, token)
    is_master = verify_api_key(cred)
    is_token_owner = verify_token(cred, raw_item.get("access_token"))
    is_account_owner = bool(
        user and (user.get("role") == "admin" or raw_item.get("user_id") in {user.get("id"), "local"})
    )
    if not is_master and not is_token_owner and not is_account_owner:
        raise HTTPException(status_code=404, detail="Media item not found.")

    output_path = raw_item.get("output_path")
    if not output_path:
        raise HTTPException(status_code=404, detail="Media file is not available on disk.")

    allowed_root = Path(settings_manager.get_all()["download_dir"]).resolve()
    file_path = Path(output_path).resolve()
    if allowed_root not in file_path.parents:
        raise HTTPException(status_code=403, detail="Access denied: file resides outside allowed storage directory.")
    if not file_path.is_file():
        raise HTTPException(status_code=404, detail="Media file is not available on disk.")
    if file_path.suffix.lower() not in _VIDEO_EXTS:
        raise HTTPException(status_code=415, detail="Preview is only supported for video files.")

    return raw_item, file_path, allowed_root


def _ensure_preview_proxy(download_id: str, source_path: Path, cache_dir: Path) -> Path:
    """Transcode a lightweight H.264/AAC MP4 preview proxy without modifying the original download."""
    safe_id = _sanitize_cache_id(download_id)
    proxy_path = (cache_dir / f"{safe_id}_preview.mp4").resolve()
    if cache_dir.resolve() not in proxy_path.parents:
        raise HTTPException(status_code=403, detail="Invalid preview proxy path.")

    lock = _get_lock(f"proxy:{safe_id}")
    with lock:
        src_mtime = source_path.stat().st_mtime
        if proxy_path.is_file() and proxy_path.stat().st_size > 0 and proxy_path.stat().st_mtime >= src_mtime:
            return proxy_path

        settings = settings_manager.get_all()
        ffmpeg_bin = resolve_ffmpeg_path(settings["ffmpeg_path"])
        if not ffmpeg_bin:
            raise HTTPException(status_code=503, detail="FFmpeg is required to generate browser-compatible preview.")

        tmp_path = (cache_dir / f"{safe_id}_preview.tmp.mp4").resolve()
        cmd = [
            ffmpeg_bin, "-y", "-hide_banner", "-loglevel", "error",
            "-threads", str(get_optimal_ffmpeg_threads()),
            "-i", str(source_path),
            "-vf", "scale=-2:'min(720,ih)'",
            "-c:v", "libx264", "-preset", "veryfast", "-crf", "28",
            "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-b:a", "128k", "-ar", "48000",
            "-movflags", "+faststart",
            str(tmp_path),
        ]
        proc = subprocess.Popen(
            cmd,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",
            creationflags=get_subprocess_creationflags(),
        )
        job = WinJobObject()
        job.assign_process(proc.pid)
        try:
            _, stderr_txt = proc.communicate(timeout=300)
        except subprocess.TimeoutExpired:
            job.terminate(1)
            tmp_path.unlink(missing_ok=True)
            raise HTTPException(status_code=504, detail="Preview transcode timed out.")
        finally:
            job.close()

        if proc.returncode != 0 or not tmp_path.is_file() or tmp_path.stat().st_size == 0:
            tmp_path.unlink(missing_ok=True)
            raise HTTPException(
                status_code=500,
                detail=f"Failed to generate compatible preview: {(stderr_txt or '').strip()[-240:]}",
            )

        os.replace(str(tmp_path), str(proxy_path))
        return proxy_path


def _ensure_filmstrip_sprite(download_id: str, source_path: Path, cache_dir: Path, duration_sec: float) -> Path:
    """Generate an 8-frame horizontal JPEG filmstrip sprite directly from the local video."""
    safe_id = _sanitize_cache_id(download_id)
    sprite_path = (cache_dir / f"{safe_id}_filmstrip.jpg").resolve()
    if cache_dir.resolve() not in sprite_path.parents:
        raise HTTPException(status_code=403, detail="Invalid filmstrip path.")

    lock = _get_lock(f"filmstrip:{safe_id}")
    with lock:
        src_mtime = source_path.stat().st_mtime
        if sprite_path.is_file() and sprite_path.stat().st_size > 0 and sprite_path.stat().st_mtime >= src_mtime:
            return sprite_path

        settings = settings_manager.get_all()
        ffmpeg_bin = resolve_ffmpeg_path(settings["ffmpeg_path"])
        if not ffmpeg_bin:
            raise HTTPException(status_code=503, detail="FFmpeg is required to generate timeline filmstrip.")

        dur = max(1.0, float(duration_sec or 1.0))
        fps_expr = f"8/{dur:.3f}"
        tmp_path = (cache_dir / f"{safe_id}_filmstrip.tmp.jpg").resolve()
        cmd = [
            ffmpeg_bin, "-y", "-hide_banner", "-loglevel", "error",
            "-threads", str(get_optimal_ffmpeg_threads()),
            "-i", str(source_path),
            "-vf", f"fps={fps_expr},scale=160:90:force_original_aspect_ratio=increase,crop=160:90,tile=8x1",
            "-frames:v", "1", "-q:v", "4",
            str(tmp_path),
        ]
        proc = subprocess.Popen(
            cmd,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",
            creationflags=get_subprocess_creationflags(),
        )
        job = WinJobObject()
        job.assign_process(proc.pid)
        try:
            _, stderr_txt = proc.communicate(timeout=90)
        except subprocess.TimeoutExpired:
            job.terminate(1)
            tmp_path.unlink(missing_ok=True)
            raise HTTPException(status_code=504, detail="Filmstrip generation timed out.")
        finally:
            job.close()

        if proc.returncode != 0 or not tmp_path.is_file() or tmp_path.stat().st_size == 0:
            tmp_path.unlink(missing_ok=True)
            raise HTTPException(
                status_code=500,
                detail=f"Failed to generate timeline filmstrip: {(stderr_txt or '').strip()[-240:]}",
            )

        os.replace(str(tmp_path), str(sprite_path))
        return sprite_path


def _stream_file_with_range(
    file_path: Path,
    range_header: Optional[str],
    media_type: str,
    is_head: bool = False,
) -> Response:
    file_size = file_path.stat().st_size
    if file_size <= 0:
        raise HTTPException(status_code=404, detail="Media file is empty.")

    base_headers = {
        "Accept-Ranges": "bytes",
        "Cache-Control": "private, max-age=3600",
    }

    start = 0
    end = file_size - 1
    status_code = 200

    if range_header:
        m = _RANGE_RE.match(range_header.strip())
        if not m:
            raise HTTPException(status_code=416, detail="Invalid Range header.")
        start_s, end_s = m.group(1), m.group(2)
        if not start_s and not end_s:
            raise HTTPException(status_code=416, detail="Invalid Range header.")
        if start_s:
            start = int(start_s)
            end = int(end_s) if end_s else file_size - 1
        else:
            suffix = int(end_s)
            start = max(0, file_size - suffix)
            end = file_size - 1

        if start >= file_size or start < 0 or end < start:
            return Response(
                status_code=416,
                headers={"Content-Range": f"bytes */{file_size}", "Accept-Ranges": "bytes"},
            )
        end = min(end, file_size - 1)
        status_code = 206
        base_headers["Content-Range"] = f"bytes {start}-{end}/{file_size}"

    content_length = (end - start) + 1
    base_headers["Content-Length"] = str(content_length)

    if is_head:
        return Response(status_code=status_code, media_type=media_type, headers=base_headers)

    def _iter_bytes(path: Path, offset: int, length: int) -> Iterator[bytes]:
        remaining = length
        chunk_size = 256 * 1024
        with open(path, "rb") as fh:
            fh.seek(offset)
            while remaining > 0:
                chunk = fh.read(min(chunk_size, remaining))
                if not chunk:
                    break
                remaining -= len(chunk)
                yield chunk

    return StreamingResponse(
        _iter_bytes(file_path, start, content_length),
        status_code=status_code,
        media_type=media_type,
        headers=base_headers,
    )


def parse_timestamp_to_seconds(ts_str: str) -> float:
    """
    Parses various timestamp inputs into total seconds.
    Supports:
      - "HH:MM:SS" (e.g. "01:23:45")
      - "MM:SS" (e.g. "05:30")
      - "SS" or float string (e.g. "45" or "12.5")
    """
    s = ts_str.strip()
    if not s:
        raise ValueError("Timestamp cannot be empty.")

    # Match pure float/int seconds
    try:
        val = float(s)
        if val < 0:
            raise ValueError("Timestamp cannot be negative.")
        return val
    except ValueError:
        pass

    parts = s.split(":")
    if len(parts) == 2:
        # MM:SS
        try:
            m = float(parts[0])
            sec = float(parts[1])
            if m < 0 or sec < 0 or sec >= 60:
                raise ValueError("Invalid minute:second format.")
            return m * 60 + sec
        except ValueError as e:
            raise ValueError(f"Invalid timestamp '{ts_str}': {e}")
    elif len(parts) == 3:
        # HH:MM:SS
        try:
            h = float(parts[0])
            m = float(parts[1])
            sec = float(parts[2])
            if h < 0 or m < 0 or sec < 0 or m >= 60 or sec >= 60:
                raise ValueError("Invalid hour:minute:second format.")
            return h * 3600 + m * 60 + sec
        except ValueError as e:
            raise ValueError(f"Invalid timestamp '{ts_str}': {e}")
    else:
        raise ValueError(f"Unrecognized timestamp format '{ts_str}'. Expected HH:MM:SS or MM:SS.")


def format_seconds_to_timestamp(total_seconds: float) -> str:
    """Formats seconds into canonical HH:MM:SS format."""
    total_sec = max(0.0, total_seconds)
    hours = int(total_sec // 3600)
    minutes = int((total_sec % 3600) // 60)
    seconds = int(total_sec % 60)
    return f"{hours:02d}:{minutes:02d}:{seconds:02d}"


@router.post("/validate", response_model=ClipEstimateResponse)
def validate_clip_timestamps(
    req: ClipCreateRequest,
    _user: Dict[str, Any] = Depends(require_current_user)
):
    """Validates start/end timestamps and calculates resulting clip duration."""
    media_type = (req.media_type or "video").lower().strip()
    export_m = (req.export_mode or "original").lower().strip()
    if media_type == "audio":
        audio_fmt = (req.audio_format or req.output_format or "mp3").lower().strip()
        if audio_fmt not in ["mp3", "m4a", "wav", "flac"]:
            audio_fmt = "mp3"
        out_fmt = audio_fmt
        note = (
            f"Audio Only ({audio_fmt.upper()}): Extracts strictly the audio stream for the selected timestamp range with zero video track."
        )
    else:
        out_fmt = "mp4" if export_m == "universal" else (req.output_format or "mp4")
        note = (
            "Universal Compatibility: Transcodes clip to standard MP4 (H.264 + AAC in yuv420p) with normalized timestamps and faststart for Windows Media Player. HDR/Dolby Vision will be tone-mapped to SDR."
            if export_m == "universal"
            else "Original Quality: Preserves source stream codecs and resolution wherever possible, with automatic A/V timestamp alignment for standard media players."
        )

    try:
        start_sec = parse_timestamp_to_seconds(req.start_time)
        end_sec = parse_timestamp_to_seconds(req.end_time)
    except ValueError as e:
        return ClipEstimateResponse(
            start_seconds=0.0,
            end_seconds=0.0,
            duration_seconds=0.0,
            duration_formatted="00:00:00",
            media_type=media_type,
            cut_mode=req.cut_mode,
            export_mode=export_m,
            output_format=out_fmt,
            is_valid=False,
            validation_error=str(e),
            export_note=note
        )

    if end_sec <= start_sec:
        return ClipEstimateResponse(
            start_seconds=start_sec,
            end_seconds=end_sec,
            duration_seconds=0.0,
            duration_formatted="00:00:00",
            media_type=media_type,
            cut_mode=req.cut_mode,
            export_mode=export_m,
            output_format=out_fmt,
            is_valid=False,
            validation_error="End time must be strictly after start time.",
            export_note=note
        )

    dur = end_sec - start_sec
    if dur < 1.0:
        return ClipEstimateResponse(
            start_seconds=start_sec,
            end_seconds=end_sec,
            duration_seconds=dur,
            duration_formatted=format_seconds_to_timestamp(dur),
            media_type=media_type,
            cut_mode=req.cut_mode,
            export_mode=export_m,
            output_format=out_fmt,
            is_valid=False,
            validation_error="Clip duration must be at least 1 second.",
            export_note=note
        )

    if dur > SAVO_MAX_CLIP_DURATION_SECONDS:
        return ClipEstimateResponse(
            start_seconds=start_sec,
            end_seconds=end_sec,
            duration_seconds=dur,
            duration_formatted=format_seconds_to_timestamp(dur),
            media_type=media_type,
            cut_mode=req.cut_mode,
            export_mode=export_m,
            output_format=out_fmt,
            is_valid=False,
            validation_error=f"Single clip length ({int(dur)}s) exceeds the maximum allowed clip duration ({SAVO_MAX_CLIP_DURATION_SECONDS}s / {round(SAVO_MAX_CLIP_DURATION_SECONDS / 3600, 1)}h). Split into shorter clips.",
            export_note=note
        )

    return ClipEstimateResponse(
        start_seconds=start_sec,
        end_seconds=end_sec,
        duration_seconds=dur,
        duration_formatted=format_seconds_to_timestamp(dur),
        media_type=media_type,
        cut_mode=req.cut_mode,
        export_mode=export_m,
        output_format=out_fmt,
        is_valid=True,
        validation_error=None,
        export_note=note
    )


@router.post("/cut", response_model=DownloadItemResponse)
async def create_clip_job(
    req: ClipCreateRequest,
    user: Dict[str, Any] = Depends(require_current_user),
    _rate: bool = Depends(check_rate_limit)
):
    """
    Queues a high-precision YouTube clip cutting job.
    Uses Mode 1 (Stream Copy) or Mode 2 (Frame-Accurate Cutting).
    """
    if not req.url or not req.url.strip():
        raise HTTPException(status_code=400, detail="Video URL is required.")

    valid, reason = is_safe_public_url(req.url.strip())
    if not valid:
        raise HTTPException(status_code=400, detail=f"Invalid or prohibited URL: {reason}")

    # Validate timestamps
    try:
        start_sec = parse_timestamp_to_seconds(req.start_time)
        end_sec = parse_timestamp_to_seconds(req.end_time)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

    if end_sec <= start_sec:
        raise HTTPException(status_code=400, detail="End time must be strictly after start time.")

    clip_duration = end_sec - start_sec
    if clip_duration < 1.0:
        raise HTTPException(status_code=400, detail="Clip duration must be at least 1 second.")
    if clip_duration > SAVO_MAX_CLIP_DURATION_SECONDS:
        raise HTTPException(
            status_code=400,
            detail=f"Single clip length ({int(clip_duration)}s) exceeds the maximum allowed clip duration ({SAVO_MAX_CLIP_DURATION_SECONDS}s)."
        )

    # Storage Quota and Queue limit checks
    user_id = user["id"]
    used_bytes = DownloadRepository.get_user_storage_used(user_id)
    limit_bytes = user.get("storage_limit_bytes", 10737418240)
    if used_bytes >= limit_bytes:
        limit_gb = limit_bytes / (1024 * 1024 * 1024)
        raise HTTPException(
            status_code=403,
            detail=f"Your account storage limit ({limit_gb:.1f} GB) has been reached. Please delete old completed files in History to free up space."
        )

    active_user_jobs = DownloadRepository.get_user_active_count(user_id)
    if active_user_jobs >= 3:
        raise HTTPException(
            status_code=429,
            detail="You already have 3 active jobs in progress. Please wait for them to finish."
        )

    queued_user_jobs = DownloadRepository.get_user_queued_count(user_id)
    if queued_user_jobs >= 10:
        raise HTTPException(
            status_code=429,
            detail="You have reached your maximum limit of 10 queued jobs."
        )

    media_type_val = (req.media_type or "video").lower().strip()
    if media_type_val not in ["video", "audio"]:
        raise HTTPException(status_code=400, detail="Invalid media_type. Must be 'video' or 'audio'.")

    export_mode_val = (req.export_mode or "original").lower().strip()
    if export_mode_val not in ["original", "universal"]:
        raise HTTPException(status_code=400, detail="Invalid export_mode. Must be 'original' or 'universal'.")

    canonical_start = format_seconds_to_timestamp(start_sec)
    canonical_end = format_seconds_to_timestamp(end_sec)

    if media_type_val == "audio":
        audio_fmt_val = (req.audio_format or req.output_format or "mp3").lower().strip()
        if audio_fmt_val not in ["mp3", "m4a", "wav", "flac"]:
            raise HTTPException(status_code=400, detail="Invalid audio_format. Must be 'mp3', 'm4a', 'wav', or 'flac'.")
        effective_output_format = audio_fmt_val
        cut_mode_str = "clip_audio"
        effective_quality = "audio"
        clip_title = f"{req.title or 'Clip'} [{canonical_start} - {canonical_end}] (Audio {audio_fmt_val.upper()})"
    else:
        # In universal compatibility mode, target output container is strictly MP4
        effective_output_format = "mp4" if export_mode_val == "universal" else (req.output_format or "mp4")
        cut_mode_str = "clip_stream_copy" if req.cut_mode == "stream_copy" else "clip_frame_accurate"
        effective_quality = req.selected_quality or "best"
        clip_title = f"{req.title or 'Clip'} [{canonical_start} - {canonical_end}] ({export_mode_val.capitalize()})"

    # Create download item in database
    item = DownloadRepository.create(
        url=req.url.strip(),
        title=clip_title,
        uploader=req.uploader,
        duration=int(clip_duration),
        thumbnail=req.thumbnail,
        selected_quality=effective_quality,
        download_mode=cut_mode_str,
        audio_format=effective_output_format,
        user_id=user_id
    )

    # Store clip parameter metadata in logs for queue_manager to pick up
    DownloadRepository.add_log_and_stage(
        item["id"],
        "clip_parameters",
        f"Clip section: {canonical_start} to {canonical_end} ({req.cut_mode}, {export_mode_val}, {effective_output_format}, {media_type_val})",
        status="queued"
    )

    # Re-fetch item with stored clip parameters
    item = DownloadRepository.get_by_id(item["id"])
    await queue_manager.broadcast("download_queued", item)
    queue_manager.notify()
    return item


@router.get("/local-source")
def get_local_clip_source(
    url: str = Query(..., min_length=1),
    user: Dict[str, Any] = Depends(require_current_user),
):
    """
    Find a completed local full-video download owned by the current user matching `url`
    so Clip Cutter can preview the actual downloaded media with zero reliance on YouTube embeds.
    """
    user_id = None if user.get("role") == "admin" and user.get("id") == "admin_master" else user["id"]
    history_items = DownloadRepository.get_history(user_id=user_id, limit=200, offset=0)
    target_yt_id = _extract_yt_id(url)
    target_url_norm = url.strip().lower()
    allowed_root = Path(settings_manager.get_all()["download_dir"]).resolve()

    matched_item: Optional[Dict[str, Any]] = None
    matched_path: Optional[Path] = None

    for item in history_items:
        if item.get("status") != "completed":
            continue
        mode = (item.get("download_mode") or "").lower()
        if mode.startswith("clip") or mode == "audio" or item.get("selected_quality") == "audio":
            continue

        raw_item = DownloadRepository.get_raw_by_id(item["id"])
        if not raw_item or not raw_item.get("output_path"):
            continue
        p = Path(raw_item["output_path"]).resolve()
        if allowed_root not in p.parents or not p.is_file():
            continue
        if p.suffix.lower() not in _VIDEO_EXTS or "[clip-" in p.name:
            continue

        item_url = (item.get("url") or "").strip().lower()
        item_yt_id = _extract_yt_id(item.get("url") or "")
        if (target_yt_id and item_yt_id == target_yt_id) or (item_url == target_url_norm):
            matched_item = raw_item
            matched_path = p
            break

    if not matched_item or not matched_path:
        return {"available": False}

    meta = probe_media_metadata(matched_path)
    duration = float(meta.get("video_duration") or meta.get("duration") or 0.0)
    compatible = _is_browser_compatible_video(meta, matched_path.suffix)
    dl_id = matched_item["id"]
    return {
        "available": True,
        "download_id": dl_id,
        "filename": matched_path.name,
        "duration": round(duration, 3),
        "width": meta.get("width"),
        "height": meta.get("height"),
        "vcodec": meta.get("vcodec"),
        "acodec": meta.get("acodec"),
        "container": matched_path.suffix.lower(),
        "browser_compatible": compatible,
        "needs_preview_transcode": not compatible,
        "stream_url": f"/api/clips/preview/{dl_id}" if compatible else f"/api/clips/preview/{dl_id}?transcode=1",
        "transcode_url": f"/api/clips/preview/{dl_id}?transcode=1",
        "filmstrip_url": f"/api/clips/filmstrip/{dl_id}",
    }


@router.api_route("/preview/{download_id}", methods=["GET", "HEAD"])
def stream_clip_preview(
    download_id: str,
    request: Request,
    transcode: bool = Query(False),
    user: Optional[Dict[str, Any]] = Depends(get_current_user),
    x_savo_api_key: Optional[str] = Header(None, alias="X-SAVO-API-KEY"),
    authorization: Optional[str] = Header(None),
    api_key: Optional[str] = Query(None),
    token: Optional[str] = Query(None),
):
    """
    Streams an authorized local downloaded video with HTTP 206 Range support for seeking.
    When `transcode=1` or when the source format isn't browser-playable, serves a cached
    H.264/AAC preview proxy without modifying the original downloaded file.
    """
    _raw_item, source_path, allowed_root = _resolve_authorized_video(
        download_id, user, x_savo_api_key, authorization, api_key, token
    )

    meta = probe_media_metadata(source_path)
    compatible = _is_browser_compatible_video(meta, source_path.suffix)
    serve_path = source_path
    media_type = "video/webm" if source_path.suffix.lower() == ".webm" else "video/mp4"

    if transcode or not compatible:
        cache_dir = _get_preview_cache_dir(allowed_root)
        serve_path = _ensure_preview_proxy(download_id, source_path, cache_dir)
        media_type = "video/mp4"

    return _stream_file_with_range(
        serve_path,
        request.headers.get("range"),
        media_type=media_type,
        is_head=(request.method == "HEAD"),
    )


@router.get("/filmstrip/{download_id}")
def get_clip_filmstrip(
    download_id: str,
    user: Optional[Dict[str, Any]] = Depends(get_current_user),
    x_savo_api_key: Optional[str] = Header(None, alias="X-SAVO-API-KEY"),
    authorization: Optional[str] = Header(None),
    api_key: Optional[str] = Query(None),
    token: Optional[str] = Query(None),
):
    """Returns a cached 8-frame horizontal JPEG filmstrip extracted directly from the downloaded video."""
    _raw_item, source_path, allowed_root = _resolve_authorized_video(
        download_id, user, x_savo_api_key, authorization, api_key, token
    )
    meta = probe_media_metadata(source_path)
    duration = float(meta.get("video_duration") or meta.get("duration") or 1.0)
    cache_dir = _get_preview_cache_dir(allowed_root)
    sprite_path = _ensure_filmstrip_sprite(download_id, source_path, cache_dir, duration)
    return FileResponse(
        path=str(sprite_path),
        media_type="image/jpeg",
        headers={"Cache-Control": "private, max-age=3600"},
    )
