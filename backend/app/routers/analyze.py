"""
Router for URL validation and media stream analysis.
"""
from typing import Dict, Any
from fastapi import APIRouter, HTTPException, Depends

from ..schemas import UrlAnalyzeRequest, VideoMetadataResponse
from ..engine import engine_service
from ..auth import require_current_user
from ..security import (
    is_safe_public_url,
    check_rate_limit,
    SAVO_MAX_DURATION_SECONDS
)

router = APIRouter(prefix="/api/analyze", tags=["analyze"])


def is_valid_url(url_str: str) -> bool:
    """Backward-compatible boolean validator using SSRF-safe public checks."""
    valid, _ = is_safe_public_url(url_str)
    return valid


@router.post("", response_model=VideoMetadataResponse)
def analyze_url(
    req: UrlAnalyzeRequest,
    user: Dict[str, Any] = Depends(require_current_user),
    _rate: bool = Depends(check_rate_limit)
):
    url = req.url.strip()
    if not url:
        raise HTTPException(status_code=400, detail="URL cannot be empty.")

    valid, reason = is_safe_public_url(url)
    if not valid:
        raise HTTPException(
            status_code=400,
            detail=f"Invalid or prohibited URL: {reason}"
        )

    try:
        metadata = engine_service.analyze_url(url)
        # Check media duration limit if duration is known and media is not an active live stream
        duration = metadata.get("duration") if isinstance(metadata, dict) else getattr(metadata, "duration", None)
        is_live = metadata.get("is_live", False) if isinstance(metadata, dict) else getattr(metadata, "is_live", False)
        if duration and not is_live:
            try:
                dur_val = float(duration)
                if dur_val > SAVO_MAX_DURATION_SECONDS:
                    hours_max = round(SAVO_MAX_DURATION_SECONDS / 3600, 1)
                    raise HTTPException(
                        status_code=400,
                        detail=f"Media duration ({int(dur_val)}s) exceeds maximum allowed duration limit ({SAVO_MAX_DURATION_SECONDS}s / {hours_max}h)."
                    )
            except (TypeError, ValueError):
                pass
        return metadata
    except HTTPException:
        raise
    except RuntimeError as e:
        raise HTTPException(status_code=422, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail="An error occurred while analyzing the media stream.")
