"""
Router for URL validation and media stream analysis.
"""
from urllib.parse import urlparse
from fastapi import APIRouter, HTTPException

from ..schemas import UrlAnalyzeRequest, VideoMetadataResponse
from ..engine import engine_service

router = APIRouter(prefix="/api/analyze", tags=["analyze"])

ALLOWED_SCHEMES = {"http", "https"}


def is_valid_url(url_str: str) -> bool:
    try:
        parsed = urlparse(url_str.strip())
        if parsed.scheme not in ALLOWED_SCHEMES:
            return False
        if not parsed.netloc:
            return False
        host = parsed.hostname or ""
        if host.lower() in {"localhost", "127.0.0.1", "0.0.0.0", "::1"}:
            return False
        return True
    except Exception:
        return False


@router.post("", response_model=VideoMetadataResponse)
def analyze_url(req: UrlAnalyzeRequest):
    url = req.url.strip()
    if not url:
        raise HTTPException(status_code=400, detail="URL cannot be empty.")

    if not is_valid_url(url):
        raise HTTPException(
            status_code=400,
            detail="Invalid video URL format. Please provide a valid HTTP or HTTPS media URL."
        )

    try:
        metadata = engine_service.analyze_url(url)
        return metadata
    except RuntimeError as e:
        raise HTTPException(status_code=422, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Unexpected error analyzing URL: {str(e)}")
