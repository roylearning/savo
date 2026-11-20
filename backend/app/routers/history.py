"""
Router for download history management, deletion, and folder opening.
"""
import os
import subprocess
from pathlib import Path
from typing import List, Optional
from fastapi import APIRouter, HTTPException, Query

from ..schemas import DownloadItemResponse
from ..database import DownloadRepository
from ..config import settings_manager

router = APIRouter(prefix="/api/history", tags=["history"])


@router.get("", response_model=List[DownloadItemResponse])
def get_history(limit: int = Query(50, ge=1, le=200), offset: int = Query(0, ge=0)):
    return DownloadRepository.get_history(limit=limit, offset=offset)


@router.delete("/{download_id}")
def delete_history_item(download_id: str, delete_file: bool = Query(False)):
    item = DownloadRepository.get_by_id(download_id)
    if not item:
        raise HTTPException(status_code=404, detail="Item not found.")

    output_path = item.get("output_path")
    deleted_from_disk = False

    if delete_file and output_path:
        p = Path(output_path)
        settings = settings_manager.get_all()
        allowed_root = Path(settings["download_dir"]).resolve()

        try:
            resolved_p = p.resolve()
            if allowed_root in resolved_p.parents and resolved_p.is_file():
                resolved_p.unlink(missing_ok=True)
                deleted_from_disk = True
        except Exception:
            pass

    deleted_from_db = DownloadRepository.delete(download_id)
    return {
        "success": deleted_from_db,
        "id": download_id,
        "deleted_from_disk": deleted_from_disk
    }


@router.post("/{download_id}/open-folder")
def open_download_folder(download_id: str):
    """Opens Windows Explorer with the downloaded file selected."""
    item = DownloadRepository.get_by_id(download_id)
    if not item:
        raise HTTPException(status_code=404, detail="Item not found.")

    output_path = item.get("output_path")
    settings = settings_manager.get_all()
    target_dir = Path(settings["download_dir"])

    if output_path and Path(output_path).exists():
        file_path = Path(output_path).resolve()
        try:
            subprocess.Popen(["explorer.exe", f"/select,{str(file_path)}"])
            return {"success": True, "path": str(file_path)}
        except Exception as e:
            raise HTTPException(status_code=500, detail=f"Failed to launch Explorer: {str(e)}")
    elif target_dir.exists():
        try:
            subprocess.Popen(["explorer.exe", str(target_dir.resolve())])
            return {"success": True, "path": str(target_dir)}
        except Exception as e:
            raise HTTPException(status_code=500, detail=f"Failed to launch Explorer: {str(e)}")
    else:
        raise HTTPException(status_code=404, detail="Download file or folder no longer exists.")
