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
        # Check media duration limit if duration is known
        duration = metadata.get("duration") if isinstance(metadata, dict) else getattr(metadata, "duration", None)
        if duration and duration > SAVO_MAX_DURATION_SECONDS:
            raise HTTPException(
                status_code=400,
                detail=f"Media duration ({duration}s) exceeds maximum allowed duration limit ({SAVO_MAX_DURATION_SECONDS}s)."
            )
        return metadata
    except HTTPException:
        raise
    except RuntimeError as e:
        raise HTTPException(status_code=422, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail="An error occurred while analyzing the media stream.")
