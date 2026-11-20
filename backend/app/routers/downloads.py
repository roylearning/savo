"""
Router for download creation, queue inspection, and cancellation.
"""
from typing import List
from fastapi import APIRouter, HTTPException

from ..schemas import DownloadCreateRequest, DownloadItemResponse
from ..database import DownloadRepository
from ..queue_manager import queue_manager

router = APIRouter(prefix="/api/downloads", tags=["downloads"])


@router.post("", response_model=DownloadItemResponse)
async def create_download(req: DownloadCreateRequest):
    if not req.url or not req.url.strip():
        raise HTTPException(status_code=400, detail="Video URL is required.")

    valid_modes = {"original", "editing", "audio"}
    if req.download_mode not in valid_modes:
        raise HTTPException(status_code=400, detail=f"Invalid download mode: {req.download_mode}")

    item = DownloadRepository.create(
        url=req.url.strip(),
        title=req.title,
        uploader=req.uploader,
        duration=req.duration,
        thumbnail=req.thumbnail,
        selected_quality=req.selected_quality,
        download_mode=req.download_mode,
        audio_format=req.audio_format or "mp3"
    )
    # Broadcast new download queued event
    await queue_manager.broadcast("download_queued", item)
    return item


@router.get("", response_model=List[DownloadItemResponse])
def get_queue():
    """Retrieve all active and pending queue items."""
    return DownloadRepository.get_queue()


@router.get("/{download_id}", response_model=DownloadItemResponse)
def get_download_status(download_id: str):
    item = DownloadRepository.get_by_id(download_id)
    if not item:
        raise HTTPException(status_code=404, detail="Download item not found.")
    return item


@router.post("/{download_id}/cancel")
async def cancel_download(download_id: str):
    item = DownloadRepository.get_by_id(download_id)
    if not item:
        raise HTTPException(status_code=404, detail="Download item not found.")

    success = await queue_manager.cancel(download_id)
    return {"success": success, "id": download_id, "status": "cancelled"}


@router.post("/{download_id}/retry")
async def retry_download(download_id: str):
    item = DownloadRepository.get_by_id(download_id)
    if not item:
        raise HTTPException(status_code=404, detail="Download item not found.")

    success = await queue_manager.retry(download_id)
    return {"success": success, "id": download_id, "status": "queued"}
