"""
Pydantic schemas for data validation and API documentation.
"""
from typing import List, Optional, Dict, Any, Union
from pydantic import BaseModel, HttpUrl, Field, field_validator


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
    is_live: bool = False
    was_live: bool = False
    live_status: Optional[str] = None
    thumbnail: Optional[str] = None
    view_count: Optional[int] = None
    upload_date: Optional[str] = None
    available_resolutions: List[ResolutionOption]
    raw_formats_count: int
    codec: Optional[str] = None
    audio_codec: Optional[str] = None
    audio_channels: Optional[str] = None
    color_space: Optional[str] = None
    aspect_ratio: Optional[str] = None
    subtitles: List[str] = Field(default_factory=list)
    description: Optional[str] = None
    avg_bitrate_mbps: Optional[float] = None
    peak_bitrate_mbps: Optional[float] = None
    bitrate_curve: Optional[List[Dict[str, Any]]] = None


class DownloadCreateRequest(BaseModel):
    url: str
    title: Optional[str] = None
    uploader: Optional[str] = None
    duration: Optional[Union[int, str]] = None
    thumbnail: Optional[str] = None
    selected_quality: str = "best"
    download_mode: str = "original"
    audio_format: str = "mp3"
    video_format: Optional[str] = None


class ClipCreateRequest(BaseModel):
    url: str
    title: Optional[str] = None
    uploader: Optional[str] = None
    duration: Optional[Union[int, str]] = None
    thumbnail: Optional[str] = None
    start_time: str  # Format: "HH:MM:SS" or "MM:SS" or float seconds as string
    end_time: str    # Format: "HH:MM:SS" or "MM:SS" or float seconds as string
    media_type: str = "video"         # "video" or "audio"
    cut_mode: str = "frame_accurate"  # "stream_copy" or "frame_accurate"
    export_mode: str = "original"     # "original" or "universal"
    output_format: str = "mp4"        # "mp4", "webm", "mp3", "m4a", "wav"
    audio_format: str = "mp3"         # "mp3", "m4a", "wav" when media_type == "audio"
    selected_quality: str = "best"    # "best", "1080", "720", etc.

    @field_validator("media_type")
    @classmethod
    def validate_media_type(cls, v: str) -> str:
        clean = (v or "video").lower().strip()
        if clean not in ["video", "audio"]:
            raise ValueError("media_type must be either 'video' or 'audio'.")
        return clean

    @field_validator("export_mode")
    @classmethod
    def validate_export_mode(cls, v: str) -> str:
        clean = (v or "original").lower().strip()
        if clean not in ["original", "universal"]:
            raise ValueError("export_mode must be either 'original' or 'universal'.")
        return clean

    @field_validator("audio_format")
    @classmethod
    def validate_audio_format(cls, v: str) -> str:
        clean = (v or "mp3").lower().strip()
        if clean not in ["mp3", "m4a", "wav", "flac"]:
            raise ValueError("audio_format must be one of 'mp3', 'm4a', 'wav', or 'flac'.")
        return clean


class ClipEstimateResponse(BaseModel):
    start_seconds: float
    end_seconds: float
    duration_seconds: float
    duration_formatted: str
    media_type: str = "video"
    cut_mode: str
    export_mode: str = "original"
    output_format: str
    is_valid: bool
    validation_error: Optional[str] = None
    export_note: Optional[str] = None


class LogEntry(BaseModel):
    timestamp: str
    stage: str
    message: str


class DownloadItemResponse(BaseModel):
    id: str
    url: str
    title: Optional[str] = None
    uploader: Optional[str] = None
    duration: Optional[Union[int, str]] = None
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
    access_token: Optional[str] = None
    user_id: Optional[str] = "local"
    file_size: int = 0
    error_message: Optional[str] = None
    file_exists: Optional[bool] = None
    category: Optional[str] = None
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


# Multi-User Account Schemas
class UserRegisterRequest(BaseModel):
    email: str = Field(..., description="User email address")
    password: str = Field(..., min_length=8, description="User password (min 8 chars)")


class UserLoginRequest(BaseModel):
    email: str = Field(..., description="User email address")
    password: str = Field(..., description="User password")


class UserProfileResponse(BaseModel):
    id: str
    email: str
    role: str
    storage_limit_bytes: int
    storage_used_bytes: int
    created_at: str
    display_name: Optional[str] = None
    avatar_url: Optional[str] = None
    auth_provider: Optional[str] = "local"


class GoogleIdTokenRequest(BaseModel):
    id_token: str = Field(..., min_length=20, description="Signed Google OIDC ID token")


class AuthConfigResponse(BaseModel):
    public_mode: bool
    auth_required: bool
    local_auto_auth: bool
    google_login_enabled: bool


class AuthTokenResponse(BaseModel):
    user: UserProfileResponse
    token: str
    expires_at: float


class StorageUsageResponse(BaseModel):
    storage_limit_bytes: int
    storage_used_bytes: int
    storage_remaining_bytes: int
    storage_limit_gb: float
    storage_used_gb: float
    usage_percentage: float
    percent_used: float
    total_files: int


class UserSettingsModel(BaseModel):
    default_quality: str
    default_mode: str
    default_audio_format: str


class UserSettingsUpdateRequest(BaseModel):
    default_quality: Optional[str] = None
    default_mode: Optional[str] = None
    default_audio_format: Optional[str] = None
