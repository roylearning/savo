export interface ResolutionOption {
  label: string;
  value: string;
  height?: number | null;
  fps?: number | null;
  has_audio: boolean;
  estimated_size?: number | null;
  note?: string | null;
}

export interface VideoMetadata {
  id: string;
  url: string;
  title: string;
  uploader?: string | null;
  channel?: string | null;
  duration?: number | null;
  duration_string?: string | null;
  thumbnail?: string | null;
  view_count?: number | null;
  upload_date?: string | null;
  available_resolutions: ResolutionOption[];
  raw_formats_count: number;
}

export type DownloadMode = 'original' | 'editing' | 'audio';
export type AudioFormat = 'mp3' | 'm4a' | 'wav';
export type DownloadStatus = 'queued' | 'downloading' | 'processing' | 'completed' | 'failed' | 'cancelled';

export interface ActivityLog {
  timestamp: string;
  stage: string;
  message: string;
}

export interface DownloadItem {
  id: string;
  url: string;
  title?: string | null;
  uploader?: string | null;
  duration?: number | null;
  thumbnail?: string | null;
  selected_quality: string;
  download_mode: DownloadMode;
  audio_format: AudioFormat;
  status: DownloadStatus;
  stage: string;
  progress_percent: number;
  speed: string;
  eta: string;
  downloaded_size_str?: string;
  total_size_str?: string;
  total_bytes: number;
  downloaded_bytes: number;
  output_path?: string | null;
  access_token?: string | null;
  file_size: number;
  error_message?: string | null;
  logs?: ActivityLog[];
  created_at: string;
  completed_at?: string | null;
}

export interface Settings {
  ytdlp_path: string;
  ffmpeg_path: string;
  node_path: string;
  download_dir: string;
  default_quality: string;
  default_mode: DownloadMode;
  default_audio_format: AudioFormat;
  max_concurrent_downloads: number;
}

export interface TestPathsResult {
  ytdlp_valid: boolean;
  ytdlp_version?: string | null;
  ytdlp_error?: string | null;
  ffmpeg_valid: boolean;
  ffmpeg_version?: string | null;
  ffmpeg_error?: string | null;
  node_valid: boolean;
  node_version?: string | null;
  node_error?: string | null;
}

export interface SystemStatus {
  ytdlp_version?: string | null;
  ytdlp_path: string;
  ffmpeg_version?: string | null;
  ffmpeg_path: string;
  node_version?: string | null;
  node_path: string;
  download_dir: string;
  download_dir_exists: boolean;
  free_disk_space_gb: number;
}

export interface UserProfile {
  id: string;
  email: string;
  role: 'user' | 'admin';
  storage_limit_bytes: number;
  storage_used_bytes: number;
  created_at: string;
}

export interface AuthResponse {
  user: UserProfile;
  token: string;
  expires_at: number;
}

export interface StorageUsage {
  storage_limit_bytes: number;
  storage_used_bytes: number;
  storage_remaining_bytes: number;
  storage_limit_gb: number;
  storage_used_gb: number;
  usage_percentage: number;
  percent_used: number;
  total_files: number;
}

export interface UserSettings {
  default_quality: string;
  default_mode: DownloadMode;
  default_audio_format: AudioFormat;
}

export type CutMode = 'stream_copy' | 'frame_accurate';
export type ExportMode = 'original' | 'universal';

export interface ClipCreateRequest {
  url: string;
  title?: string;
  uploader?: string;
  duration?: number | string;
  thumbnail?: string;
  start_time: string;
  end_time: string;
  cut_mode: CutMode;
  export_mode?: ExportMode;
  output_format: 'mp4' | 'webm';
  selected_quality: string;
}

export interface ClipEstimateResponse {
  start_seconds: number;
  end_seconds: number;
  duration_seconds: number;
  duration_formatted: string;
  cut_mode: CutMode;
  export_mode?: ExportMode;
  output_format: string;
  is_valid: boolean;
  validation_error?: string | null;
  export_note?: string | null;
}
