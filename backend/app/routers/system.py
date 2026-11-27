"""
Router for system diagnostics and hardware/environment checks.
"""
import shutil
from pathlib import Path
from typing import Dict, Any
from fastapi import APIRouter, Depends

from ..schemas import SystemStatusResponse
from ..config import settings_manager
from ..engine import engine_service
from ..auth import require_admin_user

router = APIRouter(prefix="/api/system", tags=["system"])


@router.get("/status", response_model=SystemStatusResponse)
def get_system_status(_admin: Dict[str, Any] = Depends(require_admin_user)):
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
