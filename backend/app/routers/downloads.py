"""
Router for download creation, queue inspection, and cancellation with multi-user isolation.
"""
import os
from pathlib import Path
from typing import List, Optional, Dict, Any
from fastapi import APIRouter, HTTPException, Depends, Header, Query, Request
from fastapi.responses import FileResponse

from ..schemas import DownloadCreateRequest, DownloadItemResponse
from ..database import DownloadRepository
from ..queue_manager import queue_manager
from ..config import settings_manager
from ..auth import require_current_user, get_current_user
from ..security import (
    require_api_key,
    check_rate_limit,
    is_safe_public_url,
    extract_credential,
    verify_api_key,
    verify_token,
    is_auth_enabled,
    sanitize_filename,
    SAVO_MAX_QUEUE_ITEMS,
    SAVO_MAX_DURATION_SECONDS
)

USER_MAX_ACTIVE_JOBS = int(os.environ.get("USER_MAX_ACTIVE_JOBS", "3"))
USER_MAX_QUEUED_JOBS = int(os.environ.get("USER_MAX_QUEUED_JOBS", "10"))

router = APIRouter(prefix="/api/downloads", tags=["downloads"])


@router.post("", response_model=DownloadItemResponse)
async def create_download(
    req: DownloadCreateRequest,
    user: Dict[str, Any] = Depends(require_current_user),
    _rate: bool = Depends(check_rate_limit)
):
    if not req.url or not req.url.strip():
        raise HTTPException(status_code=400, detail="Video URL is required.")

    valid, reason = is_safe_public_url(req.url.strip())
    if not valid:
        raise HTTPException(status_code=400, detail=f"Invalid or prohibited URL: {reason}")

    # Enforce global queue limit to prevent server exhaustion
    active_queue = DownloadRepository.get_queue()
    if len(active_queue) >= SAVO_MAX_QUEUE_ITEMS:
        raise HTTPException(
            status_code=429,
            detail=f"Server queue is currently at maximum capacity ({SAVO_MAX_QUEUE_ITEMS} jobs). Please wait for active downloads to finish."
        )

    # Enforce per-user active jobs limit
    user_id = user["id"]
    user_active = DownloadRepository.get_user_active_count(user_id)
    if user_active >= USER_MAX_ACTIVE_JOBS:
        raise HTTPException(
            status_code=429,
            detail=f"You already have {user_active} active downloads in progress. Please wait for them to finish."
        )

    # Enforce per-user queued jobs limit
    user_queued = DownloadRepository.get_user_queued_count(user_id)
    if user_queued >= USER_MAX_QUEUED_JOBS:
        raise HTTPException(
            status_code=429,
            detail=f"You have reached your queue limit ({USER_MAX_QUEUED_JOBS} items). Please wait for pending items to complete."
        )

    # Enforce per-user storage capacity limit
    storage_used = DownloadRepository.get_user_storage_used(user_id)
    storage_limit = user.get("storage_limit_bytes", 10737418240)
    if storage_used >= storage_limit:
        limit_gb = round(storage_limit / (1024 ** 3), 1)
        raise HTTPException(
            status_code=403,
            detail=f"Your account storage limit ({limit_gb} GB) has been reached. Please delete old completed files in History to free up space."
        )

    # Check max duration safely (accept ints or numeric strings)
    parsed_duration = None
    if req.duration is not None:
        try:
            parsed_duration = int(float(req.duration))
        except (TypeError, ValueError):
            parsed_duration = None
    if parsed_duration and parsed_duration > SAVO_MAX_DURATION_SECONDS:
        hours_max = round(SAVO_MAX_DURATION_SECONDS / 3600, 1)
        raise HTTPException(
            status_code=400,
            detail=f"Media duration ({parsed_duration}s) exceeds maximum permitted limit ({SAVO_MAX_DURATION_SECONDS}s / {hours_max}h)."
        )

    valid_modes = {"original", "editing", "audio"}
    if req.download_mode not in valid_modes:
        raise HTTPException(status_code=400, detail=f"Invalid download mode: {req.download_mode}")

    stored_fmt = req.audio_format or "mp3"
    if req.download_mode == "original" and req.video_format:
        vf = req.video_format.lower().strip()
        if vf in {"mp4", "mkv", "webm"}:
            stored_fmt = vf

    item = DownloadRepository.create(
        url=req.url.strip(),
        title=req.title,
        uploader=req.uploader,
        duration=req.duration,
        thumbnail=req.thumbnail,
        selected_quality=req.selected_quality,
        download_mode=req.download_mode,
        audio_format=stored_fmt,
        user_id=user_id
    )
    # Broadcast new download queued event
    await queue_manager.broadcast("download_queued", item)
    queue_manager.notify()
    return item


@router.get("", response_model=List[DownloadItemResponse])
def get_queue(user: Dict[str, Any] = Depends(require_current_user)):
    """Retrieve queue items owned strictly by the authenticated user."""
    # Admins or master key holders can inspect all queue items if needed; normal users only see their own
    user_id = None if user.get("role") == "admin" and user.get("id") == "admin_master" else user["id"]
    return DownloadRepository.get_queue(user_id=user_id)


@router.get("/{download_id}", response_model=DownloadItemResponse)
def get_download_status(download_id: str, user: Dict[str, Any] = Depends(require_current_user)):
    """Retrieve download status verifying ownership."""
    user_filter = None if user.get("role") == "admin" else user["id"]
    item = DownloadRepository.get_by_id_and_user(download_id, user_id=user_filter)
    if not item:
        # Return 404 to avoid leaking whether another user's download exists
        raise HTTPException(status_code=404, detail="Download item not found.")
    return item


@router.post("/{download_id}/cancel")
async def cancel_download(download_id: str, user: Dict[str, Any] = Depends(require_current_user)):
    """Cancels a pending or active download owned by the user."""
    user_filter = None if user.get("role") == "admin" else user["id"]
    item = DownloadRepository.get_by_id_and_user(download_id, user_id=user_filter)
    if not item:
        raise HTTPException(status_code=404, detail="Download item not found.")

    success = await queue_manager.cancel(download_id)
    return {"success": success, "id": download_id, "status": "cancelled"}


@router.post("/{download_id}/retry")
async def retry_download(download_id: str, user: Dict[str, Any] = Depends(require_current_user)):
    """Re-queues a failed download owned by the user."""
    user_filter = None if user.get("role") == "admin" else user["id"]
    item = DownloadRepository.get_by_id_and_user(download_id, user_id=user_filter)
    if not item:
        raise HTTPException(status_code=404, detail="Download item not found.")

    success = await queue_manager.retry(download_id)
    return {"success": success, "id": download_id, "status": "queued"}


@router.api_route("/{download_id}/file", methods=["GET", "HEAD"])
def download_media_file(
    download_id: str,
    user: Optional[Dict[str, Any]] = Depends(get_current_user),
    x_savo_api_key: Optional[str] = Header(None, alias="X-SAVO-API-KEY"),
    authorization: Optional[str] = Header(None),
    api_key: Optional[str] = Query(None),
    token: Optional[str] = Query(None),
    _rate: bool = Depends(check_rate_limit)
):
    """
    Directly streams completed media file to client device.
    Access is granted if:
      1. Authenticated user owns the download, OR
      2. Valid job access token is supplied, OR
      3. Valid master SAVO API secret is provided.
    Supports both GET (file transfer) and HEAD (availability pre-flight).
    """
    raw_item = DownloadRepository.get_raw_by_id(download_id)
    if not raw_item:
        raise HTTPException(status_code=404, detail="Download item not found.")

    # Authorization verification
    cred = extract_credential(x_savo_api_key, authorization, api_key, token)
    is_master = verify_api_key(cred)
    is_token_owner = verify_token(cred, raw_item.get("access_token"))
    is_account_owner = user and (user.get("role") == "admin" or raw_item.get("user_id") in {user.get("id"), "local"})

    if not is_master and not is_token_owner and not is_account_owner:
        # Return 404 to avoid revealing whether another user's file exists
        raise HTTPException(
            status_code=404,
            detail="Download item not found."
        )

    output_path = raw_item.get("output_path")
    if not output_path:
        raise HTTPException(status_code=404, detail="File is not yet ready or has been removed from server.")

    file_path = Path(output_path).resolve()
    if not file_path.is_file():
        raise HTTPException(status_code=404, detail="File is not yet ready or has been removed from server.")

    # Path traversal protection: Ensure file resides in the configured downloads directory
    settings = settings_manager.get_all()
    allowed_root = Path(settings["download_dir"]).resolve()
    if allowed_root not in file_path.parents and file_path != allowed_root:
        raise HTTPException(status_code=403, detail="Access denied: file resides outside allowed storage directory.")

    import mimetypes
    guessed_type, _ = mimetypes.guess_type(file_path.name)
    media_type = guessed_type or "application/octet-stream"

    filename = sanitize_filename(file_path.name)
    return FileResponse(
        path=file_path,
        filename=filename,
        media_type=media_type,
        headers={"Accept-Ranges": "bytes"}
    )
