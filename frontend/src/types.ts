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
