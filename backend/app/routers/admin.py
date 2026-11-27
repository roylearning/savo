"""
Router for Server Administration, System Telemetry, Global Settings, and User Management.
Strictly restricted to users with admin role or holders of the master SAVO_API_KEY.
"""
import shutil
from pathlib import Path
from typing import List, Dict, Any
from fastapi import APIRouter, HTTPException, Depends, Query

from ..schemas import (
    SettingsModel,
    SettingsUpdateRequest,
    TestPathsRequest,
    TestPathsResponse,
    SystemStatusResponse,
    DownloadItemResponse
)
from ..config import settings_manager
from ..engine import engine_service
from ..database import DownloadRepository, UserRepository
from ..auth import require_admin_user
from ..security import check_rate_limit

router = APIRouter(prefix="/api/admin", tags=["admin"])


@router.get("/system/status", response_model=SystemStatusResponse)
def get_system_status(_admin: Dict[str, Any] = Depends(require_admin_user)):
    """Global system diagnostics and hardware status."""
    settings = settings_manager.get_all()
    bin_test = engine_service.test_binaries()

    dl_path = Path(settings["download_dir"])
    exists = dl_path.exists()

    free_gb = 0.0
    try:
        total, used, free = shutil.disk_usage(str(dl_path if exists else Path.home()))
        free_gb = round(free / (1024 ** 3), 2)
    except Exception:
        pass

    return SystemStatusResponse(
        ytdlp_version=bin_test.get("ytdlp_version"),
        ytdlp_path=settings["ytdlp_path"],
        ffmpeg_version=bin_test.get("ffmpeg_version"),
        ffmpeg_path=settings["ffmpeg_path"],
        node_version=bin_test.get("node_version"),
        node_path=settings["node_path"],
        download_dir=settings["download_dir"],
        download_dir_exists=exists,
        free_disk_space_gb=free_gb
    )


@router.get("/settings", response_model=SettingsModel)
def get_admin_settings(_admin: Dict[str, Any] = Depends(require_admin_user)):
    """Server-level application and path configuration."""
    return settings_manager.get_all()


@router.put("/settings", response_model=SettingsModel)
def update_admin_settings(
    updates: SettingsUpdateRequest,
    _admin: Dict[str, Any] = Depends(require_admin_user)
):
    """Updates server-level binary paths and download storage root."""
    update_dict = updates.model_dump(exclude_unset=True)

    if "download_dir" in update_dict and update_dict["download_dir"]:
        target_dir = Path(update_dict["download_dir"])
        try:
            target_dir.mkdir(parents=True, exist_ok=True)
            for sub in ["Original", "Editing", "Audio"]:
                (target_dir / sub).mkdir(parents=True, exist_ok=True)
        except Exception as e:
            raise HTTPException(status_code=400, detail=f"Invalid download directory: {str(e)}")

    if "max_concurrent_downloads" in update_dict:
        val = update_dict["max_concurrent_downloads"]
        if val is not None and (val < 1 or val > 10):
            raise HTTPException(status_code=400, detail="Concurrent downloads must be between 1 and 10.")

    settings_manager.update_all(update_dict)
    return settings_manager.get_all()


@router.post("/test-paths", response_model=TestPathsResponse)
def test_admin_paths(
    req: TestPathsRequest,
    _admin: Dict[str, Any] = Depends(require_admin_user),
    _rate: bool = Depends(check_rate_limit)
):
    """Test custom or existing binary paths for yt-dlp, FFmpeg, and Node.js."""
    return engine_service.test_binaries(
        ytdlp_custom=req.ytdlp_path,
        ffmpeg_custom=req.ffmpeg_path,
        node_custom=req.node_path
    )


@router.get("/history", response_model=List[DownloadItemResponse])
def get_global_history(
    limit: int = Query(100, ge=1, le=500),
    offset: int = Query(0, ge=0),
    _admin: Dict[str, Any] = Depends(require_admin_user)
):
    """Server-wide download history across all users."""
    return DownloadRepository.get_history(user_id=None, limit=limit, offset=offset)


@router.get("/users")
def get_all_users(
    limit: int = Query(100, ge=1, le=500),
    offset: int = Query(0, ge=0),
    _admin: Dict[str, Any] = Depends(require_admin_user)
):
    """List all registered users and their current storage consumption."""
    users = UserRepository.get_all(limit=limit, offset=offset)
    enriched = []
    for u in users:
        used_bytes = DownloadRepository.get_user_storage_used(u["id"])
        enriched.append({
            **u,
            "storage_used_bytes": used_bytes
        })
    return enriched
