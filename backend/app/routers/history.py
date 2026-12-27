"""
Router for download history management, deletion, and user storage management.
"""
import os
import subprocess
from pathlib import Path
from typing import List, Optional, Dict, Any
from fastapi import APIRouter, HTTPException, Query, Depends

from ..schemas import DownloadItemResponse
from ..database import DownloadRepository
from ..config import settings_manager
from ..auth import require_current_user

router = APIRouter(prefix="/api/history", tags=["history"])


@router.get("", response_model=List[DownloadItemResponse])
def get_history(
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    category: Optional[str] = Query(None, description="Category filter: clips, audio, videos"),
    user: Dict[str, Any] = Depends(require_current_user)
):
    """Retrieve completed/failed download history owned strictly by the authenticated user with optional category filtering."""
    user_id = None if user.get("role") == "admin" and user.get("id") == "admin_master" else user["id"]
    return DownloadRepository.get_history(user_id=user_id, limit=limit, offset=offset, category=category)


@router.delete("")
def clear_history(
    user: Dict[str, Any] = Depends(require_current_user)
):
    """
    Clears completed/failed/cancelled history records owned by the authenticated user.
    Preserves files on disk and leaves active/queued downloads untouched.
    """
    user_filter = None if user.get("role") == "admin" and user.get("id") == "admin_master" else user["id"]
    deleted_count = DownloadRepository.clear_history(user_id=user_filter)
    return {
        "success": True,
        "deleted_count": deleted_count
    }


@router.delete("/{download_id}")
def delete_history_item(
    download_id: str,
    delete_file: bool = Query(False),
    user: Dict[str, Any] = Depends(require_current_user)
):
    """
    Deletes a download record and optionally removes the associated file from disk.
    Strictly restricted to the account that owns the download.
    """
    user_filter = None if user.get("role") == "admin" else user["id"]
    raw_item = DownloadRepository.get_raw_by_id_and_user(download_id, user_id=user_filter)
    if not raw_item:
        # 404 prevents leaking the existence of other users' records
        raise HTTPException(status_code=404, detail="Item not found.")

    output_path = raw_item.get("output_path")
    deleted_from_disk = False
    freed_bytes = 0

    if delete_file and output_path:
        p = Path(output_path)
        settings = settings_manager.get_all()
        allowed_root = Path(settings["download_dir"]).resolve()

        try:
            resolved_p = p.resolve()
            if allowed_root in resolved_p.parents and resolved_p.is_file():
                freed_bytes = resolved_p.stat().st_size
                resolved_p.unlink(missing_ok=True)
                deleted_from_disk = True
        except Exception:
            pass

    deleted_from_db = DownloadRepository.delete(download_id)
    return {
        "success": deleted_from_db,
        "id": download_id,
        "deleted_from_disk": deleted_from_disk,
        "freed_bytes": freed_bytes
    }


@router.post("/{download_id}/open-folder")
def open_download_folder(
    download_id: str,
    user: Dict[str, Any] = Depends(require_current_user)
):
    """Opens Windows Explorer with the downloaded file selected (desktop local/admin mode only)."""
    user_filter = None if user.get("role") == "admin" else user["id"]
    raw_item = DownloadRepository.get_raw_by_id_and_user(download_id, user_id=user_filter)
    if not raw_item:
        raise HTTPException(status_code=404, detail="Item not found.")

    output_path = raw_item.get("output_path")
    settings = settings_manager.get_all()
    target_dir = Path(settings["download_dir"])

    if output_path and Path(output_path).exists():
        file_path = Path(output_path).resolve()
        try:
            subprocess.Popen(["explorer.exe", f"/select,{str(file_path)}"])
            return {"success": True, "path": file_path.name}
        except Exception as e:
            raise HTTPException(status_code=500, detail="Failed to launch folder browser.")
    elif target_dir.exists():
        try:
            subprocess.Popen(["explorer.exe", str(target_dir.resolve())])
            return {"success": True, "path": target_dir.name}
        except Exception as e:
            raise HTTPException(status_code=500, detail="Failed to launch folder browser.")
    else:
        raise HTTPException(status_code=404, detail="Target download directory does not exist.")
