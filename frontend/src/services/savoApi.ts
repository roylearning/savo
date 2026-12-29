import type {
  AudioFormat,
  DownloadRecord,
  DriveItem,
  MediaMode,
  VideoFormat,
  VideoMetadata,
  VideoResolution,
} from '../types/savo';
import { parseMediaUrl } from '../utils/mediaParser';

export interface BackendResolutionOption {
  label: string;
  value: string;
  height?: number | null;
  fps?: number | null;
  has_audio?: boolean;
  estimated_size?: number | null;
  note?: string | null;
}

export interface BackendVideoMetadata {
  id: string;
  url: string;
  title: string;
  uploader?: string | null;
  channel?: string | null;
  duration?: number | null;
  duration_string?: string | null;
  is_live?: boolean;
  was_live?: boolean;
  live_status?: string | null;
  thumbnail?: string | null;
  view_count?: number | null;
  upload_date?: string | null;
  available_resolutions: BackendResolutionOption[];
  raw_formats_count: number;
  codec?: string | null;
  audio_codec?: string | null;
  audio_channels?: string | null;
  color_space?: string | null;
  aspect_ratio?: string | null;
  subtitles?: string[];
  description?: string | null;
  avg_bitrate_mbps?: number | null;
  peak_bitrate_mbps?: number | null;
  bitrate_curve?: Array<{ label: string; bitrateMbps: number }> | null;
}

export interface BackendDownloadItem {
  id: string;
  url: string;
  title?: string | null;
  uploader?: string | null;
  duration?: number | string | null;
  thumbnail?: string | null;
  selected_quality: string;
  download_mode: string;
  audio_format: string;
  status: string;
  stage?: string;
  progress_percent?: number;
  speed?: string;
  eta?: string;
  downloaded_size_str?: string;
  total_size_str?: string;
  total_bytes?: number;
  downloaded_bytes?: number;
  output_path?: string | null;
  access_token?: string | null;
  file_size?: number;
  error_message?: string | null;
  file_exists?: boolean | null;
  category?: string | null;
  created_at: string;
  completed_at?: string | null;
}

export interface BackendClipEstimate {
  start_seconds: number;
  end_seconds: number;
  duration_seconds: number;
  duration_formatted: string;
  media_type: string;
  cut_mode: string;
  export_mode: string;
  output_format: string;
  is_valid: boolean;
  validation_error?: string | null;
  export_note?: string | null;
}

export interface BackendLocalClipSource {
  available: boolean;
  download_id?: string;
  filename?: string;
  duration?: number;
  width?: number | null;
  height?: number | null;
  vcodec?: string | null;
  acodec?: string | null;
  container?: string | null;
  browser_compatible?: boolean;
  needs_preview_transcode?: boolean;
  stream_url?: string;
  transcode_url?: string;
  filmstrip_url?: string;
}

export interface BackendDriveStatus {
  client_configured: boolean;
  client_type?: string | null;
  client_id_masked?: string | null;
  connected: boolean;
  needs_reconnect?: boolean;
  google_email?: string | null;
  google_name?: string | null;
  last_folder_id: string;
  last_folder_name: string;
  connected_at?: string | null;
  storage_quota?: {
    limit_bytes?: number | null;
    usage_bytes?: number | null;
  } | null;
}

export interface BackendDriveUpload {
  id: string;
  download_id: string;
  user_id?: string;
  filename: string;
  mime_type?: string | null;
  folder_id?: string;
  folder_name?: string;
  file_size?: number;
  uploaded_bytes?: number;
  progress_percent?: number;
  status: string;
  drive_file_id?: string | null;
  web_view_link?: string | null;
  error_message?: string | null;
  speed_str?: string;
  eta_str?: string;
  created_at?: string;
  completed_at?: string | null;
}

export interface BackendSettings {
  ytdlp_path: string;
  ffmpeg_path: string;
  node_path: string;
  download_dir: string;
  default_quality: string;
  default_mode: string;
  default_audio_format: string;
  max_concurrent_downloads: number;
}

export interface BackendUserSettings {
  default_quality: string;
  default_mode: string;
  default_audio_format: string;
}

export interface BackendSystemStatus {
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

const RAW_API_BASE =
  (import.meta as { env?: { VITE_API_BASE_URL?: string } }).env?.VITE_API_BASE_URL ?? '';
export const API_BASE_URL = RAW_API_BASE.trim().replace(/\/+$/, '');
const SESSION_TOKEN_KEY = 'savo_session_token_v1';

export interface AuthConfig {
  public_mode: boolean;
  auth_required: boolean;
  local_auto_auth: boolean;
  google_login_enabled: boolean;
}

export interface AuthUser {
  id: string;
  email: string;
  role: string;
  storage_limit_bytes: number;
  storage_used_bytes: number;
  created_at: string;
  display_name?: string | null;
  avatar_url?: string | null;
  auth_provider?: string | null;
}

export interface AuthTokenPayload {
  user: AuthUser;
  token: string;
  expires_at: number;
}

export function getSessionToken(): string | null {
  try {
    return window.localStorage.getItem(SESSION_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setSessionToken(token: string | null): void {
  try {
    if (token && token.trim()) {
      window.localStorage.setItem(SESSION_TOKEN_KEY, token.trim());
    } else {
      window.localStorage.removeItem(SESSION_TOKEN_KEY);
    }
  } catch {
    // Ignore storage errors in restricted environments
  }
}

export function resolveApiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return API_BASE_URL ? `${API_BASE_URL}${normalized}` : normalized;
}

export function resolveMediaUrl(path: string): string {
  const full = resolveApiUrl(path);
  const tok = getSessionToken();
  if (!tok) return full;
  const sep = full.includes('?') ? '&' : '?';
  return `${full}${sep}token=${encodeURIComponent(tok)}`;
}

export function resolveWsUrl(path = '/api/ws'): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  let base: string;
  if (API_BASE_URL) {
    base = API_BASE_URL.replace(/^https:/i, 'wss:').replace(/^http:/i, 'ws:') + normalized;
  } else {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    base = `${proto}//${window.location.host}${normalized}`;
  }
  const tok = getSessionToken();
  if (!tok) return base;
  const sep = base.includes('?') ? '&' : '?';
  return `${base}${sep}token=${encodeURIComponent(tok)}`;
}

export function isTrustedAuthMessageOrigin(
  eventOrigin: string,
  extraAllowedOrigin?: string | null,
): boolean {
  if (!eventOrigin) return false;
  if (eventOrigin === window.location.origin) return true;
  if (extraAllowedOrigin) {
    try {
      if (eventOrigin === new URL(extraAllowedOrigin).origin) return true;
    } catch {
      // Ignore malformed extra origin
    }
  }
  if (API_BASE_URL) {
    try {
      if (eventOrigin === new URL(API_BASE_URL).origin) return true;
    } catch {
      return false;
    }
  }
  // In local Vite proxy development (3000 <-> 8000), accept callbacks from local loopback backend only
  const localHosts = new Set(['127.0.0.1', 'localhost']);
  try {
    const evtUrl = new URL(eventOrigin);
    if (
      localHosts.has(window.location.hostname) &&
      localHosts.has(evtUrl.hostname) &&
      evtUrl.protocol === window.location.protocol &&
      (evtUrl.port === '8000' || evtUrl.port === window.location.port)
    ) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const tok = getSessionToken();
  const res = await fetch(resolveApiUrl(path), {
    credentials: 'include',
    headers: {
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(tok ? { Authorization: `Bearer ${tok}` } : {}),
      ...(init?.headers ?? {}),
    },
    ...init,
  });

  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const payload = await res.json();
      if (typeof payload?.detail === 'string') {
        message = payload.detail;
      } else if (typeof payload?.message === 'string') {
        message = payload.message;
      }
    } catch {
      try {
        const txt = await res.text();
        if (txt.trim()) message = txt.trim().slice(0, 220);
      } catch {
        // Ignore parse failures
      }
    }
    if (
      res.status === 401 &&
      !path.startsWith('/api/auth/me') &&
      !path.startsWith('/api/auth/login') &&
      !path.startsWith('/api/auth/register') &&
      !path.startsWith('/api/auth/google')
    ) {
      window.dispatchEvent(new CustomEvent('savo:unauthorized', { detail: { message } }));
    }
    throw new Error(message);
  }

  return res.json() as Promise<T>;
}

export const savoApi = {
  health: () => apiRequest<{ status: string; app: string }>('/health'),

  getAuthConfig: () => apiRequest<AuthConfig>('/api/auth/config'),

  getMe: () => apiRequest<AuthUser>('/api/auth/me'),

  startGoogleLogin: () =>
    apiRequest<{ auth_url: string; redirect_uri: string; scopes: string[] }>(
      `/api/auth/google/start?origin=${encodeURIComponent(window.location.origin)}`,
    ),

  loginWithGoogleIdToken: (idToken: string) =>
    apiRequest<AuthTokenPayload>('/api/auth/google/token', {
      method: 'POST',
      body: JSON.stringify({ id_token: idToken }),
    }),

  loginWithEmail: (email: string, password: string) =>
    apiRequest<AuthTokenPayload>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),

  registerWithEmail: (email: string, password: string) =>
    apiRequest<AuthTokenPayload>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),

  logout: () =>
    apiRequest<{ success: boolean }>('/api/auth/logout', {
      method: 'POST',
    }),

  analyzeUrl: (url: string) =>
    apiRequest<BackendVideoMetadata>('/api/analyze', {
      method: 'POST',
      body: JSON.stringify({ url }),
    }),

  createDownload: (payload: {
    url: string;
    title?: string;
    uploader?: string;
    duration?: number | string | null;
    thumbnail?: string;
    selected_quality: string;
    download_mode: 'original' | 'editing' | 'audio';
    audio_format?: string;
    video_format?: string;
  }) =>
    apiRequest<BackendDownloadItem>('/api/downloads', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getQueue: () => apiRequest<BackendDownloadItem[]>('/api/downloads'),

  cancelDownload: (downloadId: string) =>
    apiRequest<{ success: boolean }>(`/api/downloads/${encodeURIComponent(downloadId)}/cancel`, {
      method: 'POST',
    }),

  retryDownload: (downloadId: string) =>
    apiRequest<BackendDownloadItem>(`/api/downloads/${encodeURIComponent(downloadId)}/retry`, {
      method: 'POST',
    }),

  getDownloadFileUrl: (downloadId: string, token?: string | null) => {
    const base = `/api/downloads/${encodeURIComponent(downloadId)}/file`;
    return token ? `${base}?token=${encodeURIComponent(token)}` : base;
  },

  getLocalClipSource: (url: string) =>
    apiRequest<BackendLocalClipSource>(
      `/api/clips/local-source?url=${encodeURIComponent(url)}`,
    ),

  validateClip: (payload: {
    url: string;
    title?: string;
    uploader?: string;
    duration?: number | string | null;
    thumbnail?: string;
    start_time: string;
    end_time: string;
    media_type?: 'video' | 'audio';
    cut_mode?: 'stream_copy' | 'frame_accurate';
    export_mode?: 'original' | 'universal';
    output_format?: string;
    audio_format?: string;
    selected_quality?: string;
  }) =>
    apiRequest<BackendClipEstimate>('/api/clips/validate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  cutClip: (payload: {
    url: string;
    title?: string;
    uploader?: string;
    duration?: number | string | null;
    thumbnail?: string;
    start_time: string;
    end_time: string;
    media_type?: 'video' | 'audio';
    cut_mode?: 'stream_copy' | 'frame_accurate';
    export_mode?: 'original' | 'universal';
    output_format?: string;
    audio_format?: string;
    selected_quality?: string;
  }) =>
    apiRequest<BackendDownloadItem>('/api/clips/cut', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getHistory: (limit = 100, offset = 0, category?: string) => {
    const params = new URLSearchParams({ limit: String(limit), offset: String(offset) });
    if (category) params.set('category', category);
    return apiRequest<BackendDownloadItem[]>(`/api/history?${params.toString()}`);
  },

  deleteHistoryItem: (downloadId: string, deleteFile = false) =>
    apiRequest<{ success: boolean; id: string; deleted_from_disk: boolean }>(
      `/api/history/${encodeURIComponent(downloadId)}?delete_file=${deleteFile ? 'true' : 'false'}`,
      { method: 'DELETE' },
    ),

  clearHistory: () =>
    apiRequest<{ success: boolean; deleted_count: number }>('/api/history', {
      method: 'DELETE',
    }),

  openHistoryFolder: (downloadId: string) =>
    apiRequest<{ success: boolean; path: string }>(
      `/api/history/${encodeURIComponent(downloadId)}/open-folder`,
      { method: 'POST' },
    ),

  getSettings: () => apiRequest<BackendSettings>('/api/settings'),

  updateSettings: (patch: Partial<BackendSettings>) =>
    apiRequest<BackendSettings>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),

  getUserSettings: () => apiRequest<BackendUserSettings>('/api/user/settings'),

  updateUserSettings: (patch: Partial<BackendUserSettings>) =>
    apiRequest<BackendUserSettings>('/api/user/settings', {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),

  getSystemStatus: () => apiRequest<BackendSystemStatus>('/api/system/status'),

  getGoogleDriveStatus: () => apiRequest<BackendDriveStatus>('/api/google-drive/status'),

  startGoogleDriveOAuth: () =>
    apiRequest<{ auth_url: string; redirect_uri: string }>('/api/google-drive/oauth/start'),

  disconnectGoogleDrive: () =>
    apiRequest<{ success: boolean; disconnected: boolean }>('/api/google-drive/disconnect', {
      method: 'POST',
    }),

  listGoogleDriveFolders: (parentId = 'root', search?: string) => {
    const params = new URLSearchParams({ parent_id: parentId });
    if (search) params.set('search', search);
    return apiRequest<{
      parent_id: string;
      current_folder_name: string;
      breadcrumbs: Array<{ id: string; name: string }>;
      folders: Array<{ id: string; name: string; parents?: string[]; modified_time?: string | null }>;
    }>(`/api/google-drive/folders?${params.toString()}`);
  },

  createGoogleDriveFolder: (name: string, parentId = 'root') =>
    apiRequest<{ id: string; name: string }>('/api/google-drive/folders', {
      method: 'POST',
      body: JSON.stringify({ name, parent_id: parentId }),
    }),

  ensureGoogleDriveFolder: (name: string, parentId = 'root') =>
    apiRequest<{ id: string; name: string; created?: boolean }>('/api/google-drive/folders/ensure', {
      method: 'POST',
      body: JSON.stringify({ name, parent_id: parentId }),
    }),

  startGoogleDriveUpload: (payload: {
    download_id: string;
    folder_id?: string;
    folder_name?: string;
    conflict_mode?: 'keep_both' | 'overwrite' | 'rename';
  }) =>
    apiRequest<BackendDriveUpload>('/api/google-drive/upload', {
      method: 'POST',
      body: JSON.stringify({
        download_id: payload.download_id,
        folder_id: payload.folder_id ?? 'root',
        folder_name: payload.folder_name ?? 'My Drive',
        conflict_mode: payload.conflict_mode ?? 'keep_both',
      }),
    }),

  listGoogleDriveUploads: (limit = 100) =>
    apiRequest<BackendDriveUpload[]>(`/api/google-drive/uploads?limit=${limit}`),

  cancelGoogleDriveUpload: (uploadId: string) =>
    apiRequest<{ success: boolean }>(`/api/google-drive/uploads/${encodeURIComponent(uploadId)}/cancel`, {
      method: 'POST',
    }),

  retryGoogleDriveUpload: (uploadId: string) =>
    apiRequest<BackendDriveUpload>(`/api/google-drive/uploads/${encodeURIComponent(uploadId)}/retry`, {
      method: 'POST',
    }),

  verifyGoogleDriveUpload: (uploadId: string) =>
    apiRequest<BackendDriveUpload>(`/api/google-drive/uploads/${encodeURIComponent(uploadId)}/verify`, {
      method: 'POST',
    }),
};

// ---------------------------------------------------------------------------
// Mappers between SAVO backend schemas and AI Studio UI types
// ---------------------------------------------------------------------------

export function formatSecondsToHMS(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)}`;
}

export function resolutionToBackendValue(res: VideoResolution): string {
  switch (res) {
    case '4K':
      return '2160';
    case '1440p':
      return '1440';
    case '1080p':
      return '1080';
    case '720p':
      return '720';
    case '480p':
      return '480';
  }
}

export function backendValueToResolution(val?: string | null): VideoResolution {
  switch ((val ?? '').trim()) {
    case '2160':
    case '4K':
    case 'best':
      return '4K';
    case '1440':
    case '1440p':
      return '1440p';
    case '1080':
    case '1080p':
      return '1080p';
    case '720':
    case '720p':
      return '720p';
    case '480':
    case '480p':
    case '360':
      return '480p';
    default:
      return '1080p';
  }
}

function formatViewsCount(views?: number | null): string {
  if (!views || views <= 0) return '—';
  if (views >= 1_000_000) return `${(views / 1_000_000).toFixed(1)}M views`;
  if (views >= 1_000) return `${(views / 1_000).toFixed(1)}K views`;
  return `${views} views`;
}

function formatUploadDate(uploadDate?: string | null): string {
  if (!uploadDate || !/^\d{8}$/.test(uploadDate)) return '—';
  return `${uploadDate.slice(0, 4)}-${uploadDate.slice(4, 6)}-${uploadDate.slice(6, 8)}`;
}

function normalizeDisplayFormat(
  rawFmt: string | undefined | null,
  isAudio: boolean,
): VideoFormat | AudioFormat {
  const clean = (rawFmt ?? '').toLowerCase().trim();
  if (isAudio) {
    if (clean === 'flac') return 'FLAC';
    if (clean === 'wav') return 'WAV';
    if (clean === 'm4a' || clean === 'aac') return 'M4A';
    return 'MP3';
  }
  if (clean === 'mkv') return 'MKV';
  if (clean === 'webm') return 'WebM';
  return 'MP4';
}

function formatRelativeTimestamp(iso?: string | null): string {
  if (!iso) return 'Recently';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return 'Recently';
  const now = new Date();
  const sameDay = dt.toDateString() === now.toDateString();
  const timeStr = dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (sameDay) return `Today, ${timeStr}`;
  return `${dt.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${timeStr}`;
}

function parseClipRangeFromTitle(title?: string | null): { startSec: number; endSec: number } | undefined {
  if (!title) return undefined;
  const match = title.match(/\[(\d{2}:\d{2}:\d{2})\s*-\s*(\d{2}:\d{2}:\d{2})\]/);
  if (!match) return undefined;
  const toSec = (hms: string) => {
    const [h, m, s] = hms.split(':').map(Number);
    return h * 3600 + m * 60 + s;
  };
  return { startSec: toSec(match[1]), endSec: toSec(match[2]) };
}

const FALLBACK_THUMB = `${(import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/savo/'}src/assets/images/hero_default_cinema_1798267098901.jpg`;

export function mapBackendMetadataToVideo(meta: BackendVideoMetadata): VideoMetadata {
  const parsed = parseMediaUrl(meta.url);
  const resSet = new Set<VideoResolution>();
  let maxFps = 30;

  for (const opt of meta.available_resolutions ?? []) {
    if (opt.value === '2160') resSet.add('4K');
    else if (opt.value === '1440') resSet.add('1440p');
    else if (opt.value === '1080') resSet.add('1080p');
    else if (opt.value === '720') resSet.add('720p');
    else if (opt.value === '480' || opt.value === '360') resSet.add('480p');
    if (opt.fps && opt.fps > maxFps) maxFps = Math.round(opt.fps);
  }

  const order: VideoResolution[] = ['4K', '1440p', '1080p', '720p', '480p'];
  const availableResolutions = order.filter((r) => resSet.has(r));
  if (availableResolutions.length === 0) availableResolutions.push('1080p');

  const avgBitrate = meta.avg_bitrate_mbps ?? 0;
  const peakBitrate = meta.peak_bitrate_mbps ?? avgBitrate;
  const bitrateCurve =
    meta.bitrate_curve && meta.bitrate_curve.length > 0
      ? meta.bitrate_curve
      : avgBitrate > 0
        ? [{ label: 'Avg', bitrateMbps: avgBitrate }]
        : [];

  return {
    id: meta.id || `vid-${Date.now()}`,
    url: meta.url,
    title: meta.title || 'Untitled Media',
    channel: meta.uploader || meta.channel || parsed.platformName,
    platform: parsed.platform,
    platformName: parsed.platformName,
    durationSec: typeof meta.duration === 'number' && meta.duration > 0 ? meta.duration : 0,
    publishedAt: formatUploadDate(meta.upload_date),
    viewsLabel: formatViewsCount(meta.view_count),
    thumbnail: meta.thumbnail || FALLBACK_THUMB,
    backdropAccent: 'rgba(56, 189, 248, 0.14)',
    description: meta.description || '',
    fps: maxFps,
    aspectRatio: meta.aspect_ratio || '16:9',
    colorSpace: meta.color_space || 'SDR (Rec.709)',
    codec: meta.codec || 'Source stream',
    audioCodec: meta.audio_codec || 'Source audio',
    audioChannels: meta.audio_channels || 'Stereo',
    peakBitrateMbps: peakBitrate,
    avgBitrateMbps: avgBitrate,
    subtitles: meta.subtitles ?? [],
    availableResolutions,
    bitrateCurve,
  };
}

export function mapBackendDownloadToRecord(
  item: BackendDownloadItem,
  syncedDownloadIds: Set<string>,
): DownloadRecord {
  const parsed = parseMediaUrl(item.url);
  const rawMode = (item.download_mode || '').toLowerCase();
  const isClip = rawMode.startsWith('clip') || item.category === 'clips';
  const isAudio =
    rawMode === 'audio' ||
    rawMode === 'clip_audio' ||
    item.selected_quality === 'audio' ||
    item.category === 'audio';

  const mode: MediaMode = isAudio ? 'audio' : 'video';
  const kind: DownloadRecord['kind'] = isClip ? 'clip' : isAudio ? 'audio' : 'video';
  const extFromPath = item.output_path ? item.output_path.split('.').pop() : undefined;
  const format = normalizeDisplayFormat(
    isAudio ? item.audio_format : (extFromPath || item.audio_format),
    isAudio,
  );
  const sizeMB = Number(((item.file_size ?? 0) / (1024 * 1024)).toFixed(1));
  const durationNum =
    typeof item.duration === 'number'
      ? item.duration
      : item.duration
        ? Number.parseInt(String(item.duration), 10) || 0
        : 0;

  const qualityLabel = isAudio
    ? `${format} Audio`
    : isClip
      ? `${item.selected_quality === 'best' ? 'Source' : `${item.selected_quality}p`} · Clip`
      : item.selected_quality === 'best'
        ? 'Best Available'
        : /^\d+$/.test(item.selected_quality)
          ? `${item.selected_quality}p`
          : item.selected_quality;

  return {
    id: item.id,
    videoId: item.id,
    url: item.url,
    title: item.title || item.url,
    platformName: parsed.platformName,
    thumbnail: item.thumbnail || FALLBACK_THUMB,
    mode,
    qualityLabel,
    format,
    sizeMB,
    durationSec: durationNum,
    kind,
    status: syncedDownloadIds.has(item.id) ? 'synced' : 'completed',
    downloadedAt: formatRelativeTimestamp(item.completed_at || item.created_at),
    clipRange: isClip ? parseClipRangeFromTitle(item.title) : undefined,
  };
}

export function mapBackendUploadToDriveItem(
  upload: BackendDriveUpload,
  historyById: Map<string, DownloadRecord>,
): DriveItem {
  const linked = historyById.get(upload.download_id);
  const ext = (upload.filename.split('.').pop() || '').toUpperCase() || linked?.format || 'FILE';
  const rawFolder = (upload.folder_name || '').toLowerCase();
  let folder: DriveItem['folder'] = '4K Masters';
  if (
    linked?.kind === 'audio' ||
    rawFolder.includes('audio') ||
    ['MP3', 'M4A', 'WAV', 'FLAC'].includes(ext)
  ) {
    folder = 'Audio Stems';
  } else if (linked?.kind === 'clip' || rawFolder.includes('clip') || upload.filename.includes('[clip-')) {
    folder = 'Trimmed Clips';
  }

  return {
    id: upload.id,
    name: upload.filename,
    folder,
    format: ext,
    sizeMB: Number((((upload.file_size ?? upload.uploaded_bytes ?? 0) as number) / (1024 * 1024)).toFixed(1)),
    modifiedAt: formatRelativeTimestamp(upload.completed_at || upload.created_at),
    thumbnail: linked?.thumbnail,
  };
}
