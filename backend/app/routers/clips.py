"""
SAVO — Clip Cutter Router.
Handles clip preview estimation, time validation, and clip job dispatch.
"""
import re
from typing import Dict, Any, Tuple
from fastapi import APIRouter, HTTPException, Depends

from ..schemas import ClipCreateRequest, ClipEstimateResponse, DownloadItemResponse
from ..database import DownloadRepository, UserRepository
from ..queue_manager import queue_manager
from ..auth import require_current_user
from ..security import (
    check_rate_limit,
    is_safe_public_url,
    SAVO_MAX_QUEUE_ITEMS,
    SAVO_MAX_CLIP_DURATION_SECONDS
)

router = APIRouter(prefix="/api/clips", tags=["clips"])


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
        if audio_fmt not in ["mp3", "m4a", "wav"]:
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
        if audio_fmt_val not in ["mp3", "m4a", "wav"]:
            raise HTTPException(status_code=400, detail="Invalid audio_format. Must be 'mp3', 'm4a', or 'wav'.")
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
