"""
Router for settings configuration and binary path testing.
"""
from pathlib import Path
from typing import Dict, Any
from fastapi import APIRouter, HTTPException, Depends

from ..schemas import SettingsModel, SettingsUpdateRequest, TestPathsRequest, TestPathsResponse
from ..config import settings_manager
from ..engine import engine_service
from ..auth import require_admin_user
from ..security import check_rate_limit

router = APIRouter(prefix="/api/settings", tags=["settings"])


@router.get("", response_model=SettingsModel)
def get_settings(_admin: Dict[str, Any] = Depends(require_admin_user)):
    return settings_manager.get_all()


@router.put("", response_model=SettingsModel)
def update_settings(updates: SettingsUpdateRequest, _admin: Dict[str, Any] = Depends(require_admin_user)):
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
def test_paths(
    req: TestPathsRequest,
    _admin: Dict[str, Any] = Depends(require_admin_user),
    _rate: bool = Depends(check_rate_limit)
):
    """Test custom or existing binary paths for yt-dlp, FFmpeg, and Node.js."""
    results = engine_service.test_binaries(
        ytdlp_custom=req.ytdlp_path,
        ffmpeg_custom=req.ffmpeg_path,
        node_custom=req.node_path
    )
    return results
