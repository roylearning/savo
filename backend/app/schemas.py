"""
Pydantic schemas for data validation and API documentation.
"""
from typing import List, Optional, Dict, Any
from pydantic import BaseModel, HttpUrl, Field


class UrlAnalyzeRequest(BaseModel):
    url: str = Field(..., description="The media URL to analyze")


class FormatOption(BaseModel):
    format_id: str
    resolution: str
    height: Optional[int] = None
    width: Optional[int] = None
    fps: Optional[float] = None
    vcodec: Optional[str] = None
    acodec: Optional[str] = None
    filesize: Optional[int] = None
    filesize_approx: Optional[int] = None
    ext: str
    note: Optional[str] = None
    is_video_only: bool = False
    is_audio_only: bool = False


class ResolutionOption(BaseModel):
    label: str  # e.g., "4K (2160p)", "2K (1440p)", "1080p", "720p", "480p", "360p", "Audio Only"
    value: str  # e.g., "2160", "1440", "1080", "720", "480", "360", "audio"
    height: Optional[int] = None
    fps: Optional[float] = None
    has_audio: bool = True
    estimated_size: Optional[int] = None
    note: Optional[str] = None


class VideoMetadataResponse(BaseModel):
    id: str
    url: str
    title: str
    uploader: Optional[str] = None
    channel: Optional[str] = None
    duration: Optional[int] = None
    duration_string: Optional[str] = None
    thumbnail: Optional[str] = None
    view_count: Optional[int] = None
    upload_date: Optional[str] = None
    available_resolutions: List[ResolutionOption]
    raw_formats_count: int


class DownloadCreateRequest(BaseModel):
    url: str
    title: Optional[str] = None
    uploader: Optional[str] = None
    duration: Optional[int] = None
    thumbnail: Optional[str] = None
    selected_quality: str = "best"
    download_mode: str = "original"
    audio_format: str = "mp3"


class LogEntry(BaseModel):
    timestamp: str
    stage: str
    message: str


class DownloadItemResponse(BaseModel):
    id: str
    url: str
    title: Optional[str] = None
    uploader: Optional[str] = None
    duration: Optional[int] = None
    thumbnail: Optional[str] = None
    selected_quality: str
    download_mode: str
    audio_format: str
    status: str
    stage: str = "request_received"
    progress_percent: float = 0.0
    speed: str = ""
    eta: str = ""
    downloaded_size_str: str = ""
    total_size_str: str = ""
    total_bytes: int = 0
    downloaded_bytes: int = 0
    output_path: Optional[str] = None
    file_size: int = 0
    error_message: Optional[str] = None
    logs: List[Dict[str, Any]] = []
    created_at: str
    completed_at: Optional[str] = None


class SettingsModel(BaseModel):
    ytdlp_path: str
    ffmpeg_path: str
    node_path: str
    download_dir: str
    default_quality: str
    default_mode: str
    default_audio_format: str
    max_concurrent_downloads: int


class SettingsUpdateRequest(BaseModel):
    ytdlp_path: Optional[str] = None
    ffmpeg_path: Optional[str] = None
    node_path: Optional[str] = None
    download_dir: Optional[str] = None
    default_quality: Optional[str] = None
    default_mode: Optional[str] = None
    default_audio_format: Optional[str] = None
    max_concurrent_downloads: Optional[int] = None


class TestPathsRequest(BaseModel):
    ytdlp_path: Optional[str] = None
    ffmpeg_path: Optional[str] = None
    node_path: Optional[str] = None


class TestPathsResponse(BaseModel):
    ytdlp_valid: bool
    ytdlp_version: Optional[str] = None
    ytdlp_error: Optional[str] = None
    ffmpeg_valid: bool
    ffmpeg_version: Optional[str] = None
    ffmpeg_error: Optional[str] = None
    node_valid: bool
    node_version: Optional[str] = None
    node_error: Optional[str] = None


class SystemStatusResponse(BaseModel):
    ytdlp_version: Optional[str] = None
    ytdlp_path: str
    ffmpeg_version: Optional[str] = None
    ffmpeg_path: str
    node_version: Optional[str] = None
    node_path: str
    download_dir: str
    download_dir_exists: bool
    free_disk_space_gb: float
