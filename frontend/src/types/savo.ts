export type NavSection =
  | 'home'
  | 'analyzer'
  | 'cutter'
  | 'history'
  | 'drive'
  | 'settings';

export type MediaMode = 'video' | 'audio';

export type VideoResolution = '4K' | '1440p' | '1080p' | '720p' | '480p';
export type VideoFormat = 'MP4' | 'MKV' | 'WebM';
export type AudioFormat = 'FLAC' | 'WAV' | 'M4A' | 'MP3';

export type PlatformId =
  | 'youtube'
  | 'vimeo'
  | 'tiktok'
  | 'x'
  | 'instagram'
  | 'twitch'
  | 'unknown';

export interface StreamProfile {
  label: string;
  bitrateMbps: number;
}

export interface VideoMetadata {
  id: string;
  url: string;
  title: string;
  channel: string;
  platform: PlatformId;
  platformName: string;
  durationSec: number;
  publishedAt: string;
  viewsLabel: string;
  thumbnail: string;
  backdropAccent: string;
  description: string;
  fps: number;
  aspectRatio: string;
  colorSpace: string;
  codec: string;
  audioCodec: string;
  audioChannels: string;
  peakBitrateMbps: number;
  avgBitrateMbps: number;
  subtitles: string[];
  availableResolutions: VideoResolution[];
  bitrateCurve: StreamProfile[];
}

export interface DownloadRecord {
  id: string;
  videoId: string;
  url: string;
  title: string;
  platformName: string;
  thumbnail: string;
  mode: MediaMode;
  qualityLabel: string;
  format: VideoFormat | AudioFormat;
  sizeMB: number;
  durationSec: number;
  kind: 'video' | 'audio' | 'clip';
  status: 'completed' | 'synced';
  downloadedAt: string;
  clipRange?: { startSec: number; endSec: number };
}

export interface DriveItem {
  id: string;
  name: string;
  folder: '4K Masters' | 'Audio Stems' | 'Trimmed Clips';
  format: string;
  sizeMB: number;
  modifiedAt: string;
  thumbnail?: string;
}

export type ThemePreference = 'light' | 'dark' | 'default';

export interface SavoSettings {
  themePreference: ThemePreference;
  defaultResolution: VideoResolution;
  defaultVideoFormat: VideoFormat;
  defaultAudioFormat: AudioFormat;
  backdropDimness: 'subtle' | 'balanced' | 'deep';
  enable3DPrism: boolean;
  reduceMotion: boolean;
  autoSyncDrive: boolean;
  downloadDirectory: string;
}
