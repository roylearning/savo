import {
  VideoMetadata,
  DownloadItem,
  Settings,
  TestPathsResult,
  SystemStatus,
  DownloadMode,
  AudioFormat,
  UserProfile,
  AuthResponse,
  StorageUsage,
  UserSettings,
  ClipCreateRequest,
  ClipEstimateResponse,
  GoogleDriveStatus,
  GoogleDriveFolderListResponse,
  GoogleDriveDuplicateCheck,
  GoogleDriveUploadItem
} from './types';

export function getApiBaseUrl(): string {
  // 1. User manual override stored in localStorage
  try {
    const custom = localStorage.getItem('savo_api_endpoint');
    if (custom && custom.trim()) {
      let clean = custom.trim().replace(/\/+$/, '');
      if (!clean.endsWith('/api')) {
        clean = `${clean}/api`;
      }
      return clean;
    }
  } catch {
    // localStorage might be unavailable in private browsing
  }

  // 2. Build-time environment variable
  const envUrl = import.meta.env.VITE_API_BASE_URL;
  if (envUrl && typeof envUrl === 'string' && envUrl.trim()) {
    let clean = envUrl.trim().replace(/\/+$/, '');
    if (!clean.endsWith('/api')) {
      clean = `${clean}/api`;
    }
    return clean;
  }

  // 3. Fallback: standard relative /api (local dev or reverse-proxied origin)
  return '/api';
}

export function setCustomApiEndpoint(endpoint: string): void {
  try {
    if (!endpoint || !endpoint.trim()) {
      localStorage.removeItem('savo_api_endpoint');
    } else {
      localStorage.setItem('savo_api_endpoint', endpoint.trim());
    }
  } catch {
    // Ignore storage errors
  }
}

export function getCustomApiEndpoint(): string | null {
  try {
    return localStorage.getItem('savo_api_endpoint') || null;
  } catch {
    return null;
  }
}

export function getSessionToken(): string | null {
  try {
    return localStorage.getItem('savo_session_token') || null;
  } catch {
    return null;
  }
}

export function setSessionToken(token: string | null): void {
  try {
    if (!token || !token.trim()) {
      localStorage.removeItem('savo_session_token');
    } else {
      localStorage.setItem('savo_session_token', token.trim());
    }
  } catch {
    // Ignore storage errors
  }
}

export function getApiKey(): string | null {
  // Master API secrets should NEVER be baked into client build artifacts.
  // Only runtime user-configured keys stored in the user's private browser session are used.
  try {
    const custom = localStorage.getItem('savo_api_key');
    if (custom && custom.trim()) {
      return custom.trim();
    }
  } catch {
    // Ignore storage errors
  }
  return null;
}

export function setApiKey(key: string): void {
  try {
    if (!key || !key.trim()) {
      localStorage.removeItem('savo_api_key');
    } else {
      localStorage.setItem('savo_api_key', key.trim());
    }
  } catch {
    // Ignore storage errors
  }
}

export function getMediaDownloadUrl(downloadId: string, accessToken?: string | null): string {
  const base = getApiBaseUrl();
  const params = new URLSearchParams();
  if (accessToken && accessToken.trim()) {
    params.set('token', accessToken.trim());
  } else {
    const sessionToken = getSessionToken();
    if (sessionToken) {
      params.set('token', sessionToken);
    } else {
      const key = getApiKey();
      if (key) {
        params.set('api_key', key);
      }
    }
  }
  const qs = params.toString();
  return `${base}/downloads/${downloadId}/file${qs ? `?${qs}` : ''}`;
}

async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const apiKey = getApiKey();
  const sessionToken = getSessionToken();
  const headers = new Headers(init.headers || {});

  if (sessionToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${sessionToken}`);
  }
  if (sessionToken && !headers.has('X-SAVO-SESSION-TOKEN')) {
    headers.set('X-SAVO-SESSION-TOKEN', sessionToken);
  }
  if (apiKey && !headers.has('X-SAVO-API-KEY')) {
    headers.set('X-SAVO-API-KEY', apiKey);
  }

  return fetch(input, { ...init, headers, credentials: 'include' });
}

async function handleResponse<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let errorDetail = 'An unexpected error occurred.';
    try {
      const errorJson = await res.json();
      errorDetail = errorJson.detail || errorJson.message || JSON.stringify(errorJson);
    } catch {
      errorDetail = await res.text() || res.statusText;
    }
    throw new Error(errorDetail);
  }
  return res.json();
}

export const api = {
  getDownloadFileUrl(downloadId: string, accessToken?: string | null): string {
    return getMediaDownloadUrl(downloadId, accessToken);
  },

  async checkHealth(targetBase?: string, customKey?: string): Promise<{ ok: boolean; status?: any; error?: string }> {
    const base = targetBase ? targetBase.replace(/\/+$/, '') : getApiBaseUrl();
    const healthUrl = base.endsWith('/api') ? `${base.slice(0, -4)}/health` : `${base}/health`;
    const headers: Record<string, string> = {};
    const keyToUse = customKey !== undefined ? customKey : getApiKey();
    if (keyToUse) {
      headers['X-SAVO-API-KEY'] = keyToUse;
    }
    try {
      const res = await fetch(healthUrl, { method: 'GET', headers, signal: AbortSignal.timeout(5000) });
      if (res.ok) {
        const data = await res.json();
        return { ok: true, status: data };
      }
      return { ok: false, error: `HTTP ${res.status}` };
    } catch (e: any) {
      return { ok: false, error: e.message || 'Connection refused' };
    }
  },

  async analyzeUrl(url: string): Promise<VideoMetadata> {
    const res = await authFetch(`${getApiBaseUrl()}/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url })
    });
    return handleResponse<VideoMetadata>(res);
  },

  async createDownload(data: {
    url: string;
    title?: string | null;
    uploader?: string | null;
    duration?: number | null;
    thumbnail?: string | null;
    selected_quality: string;
    download_mode: DownloadMode;
    audio_format: AudioFormat;
  }): Promise<DownloadItem> {
    const res = await authFetch(`${getApiBaseUrl()}/downloads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
    });
    return handleResponse<DownloadItem>(res);
  },

  async getQueue(): Promise<DownloadItem[]> {
    const res = await authFetch(`${getApiBaseUrl()}/downloads`);
    return handleResponse<DownloadItem[]>(res);
  },

  async cancelDownload(id: string): Promise<{ success: boolean; id: string }> {
    const res = await authFetch(`${getApiBaseUrl()}/downloads/${id}/cancel`, {
      method: 'POST'
    });
    return handleResponse(res);
  },

  async retryDownload(id: string): Promise<{ success: boolean; id: string }> {
    const res = await authFetch(`${getApiBaseUrl()}/downloads/${id}/retry`, {
      method: 'POST'
    });
    return handleResponse(res);
  },

  async getHistory(limit = 50, offset = 0, category?: string): Promise<DownloadItem[]> {
    const catQuery = category ? `&category=${encodeURIComponent(category)}` : '';
    const res = await authFetch(`${getApiBaseUrl()}/history?limit=${limit}&offset=${offset}${catQuery}`);
    return handleResponse<DownloadItem[]>(res);
  },

  async deleteHistoryItem(id: string, deleteFile = false): Promise<{ success: boolean; deleted_from_disk: boolean }> {
    const res = await authFetch(`${getApiBaseUrl()}/history/${id}?delete_file=${deleteFile}`, {
      method: 'DELETE'
    });
    return handleResponse(res);
  },

  async openDownloadFolder(id: string): Promise<{ success: boolean; path: string }> {
    const res = await authFetch(`${getApiBaseUrl()}/history/${id}/open-folder`, {
      method: 'POST'
    });
    return handleResponse(res);
  },

  async getSettings(): Promise<Settings> {
    const res = await authFetch(`${getApiBaseUrl()}/settings`);
    return handleResponse<Settings>(res);
  },

  async updateSettings(settings: Partial<Settings>): Promise<Settings> {
    const res = await authFetch(`${getApiBaseUrl()}/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(settings)
    });
    return handleResponse<Settings>(res);
  },

  async testPaths(paths: {
    ytdlp_path?: string;
    ffmpeg_path?: string;
    node_path?: string;
  }): Promise<TestPathsResult> {
    const res = await authFetch(`${getApiBaseUrl()}/settings/test-paths`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(paths)
    });
    return handleResponse<TestPathsResult>(res);
  },

  async getSystemStatus(): Promise<SystemStatus> {
    const res = await authFetch(`${getApiBaseUrl()}/system/status`);
    return handleResponse<SystemStatus>(res);
  },

  // Account Authentication API
  async register(data: { email: string; password: string }): Promise<AuthResponse> {
    const res = await authFetch(`${getApiBaseUrl()}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
    });
    const authData = await handleResponse<AuthResponse>(res);
    setSessionToken(authData.token);
    return authData;
  },

  async login(data: { email: string; password: string }): Promise<AuthResponse> {
    const res = await authFetch(`${getApiBaseUrl()}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
    });
    const authData = await handleResponse<AuthResponse>(res);
    setSessionToken(authData.token);
    return authData;
  },

  async logout(): Promise<void> {
    try {
      await authFetch(`${getApiBaseUrl()}/auth/logout`, { method: 'POST' });
    } finally {
      setSessionToken(null);
    }
  },

  async getMe(): Promise<UserProfile> {
    const res = await authFetch(`${getApiBaseUrl()}/auth/me`);
    return handleResponse<UserProfile>(res);
  },

  async getStorageUsage(): Promise<StorageUsage> {
    const res = await authFetch(`${getApiBaseUrl()}/auth/storage`);
    return handleResponse<StorageUsage>(res);
  },

  async getUserSettings(): Promise<UserSettings> {
    const res = await authFetch(`${getApiBaseUrl()}/user/settings`);
    return handleResponse<UserSettings>(res);
  },

  async updateUserSettings(settings: Partial<UserSettings>): Promise<UserSettings> {
    const res = await authFetch(`${getApiBaseUrl()}/user/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(settings)
    });
    return handleResponse<UserSettings>(res);
  },

  // Admin Routes (for Server Admins)
  async getAdminSettings(): Promise<Settings> {
    const res = await authFetch(`${getApiBaseUrl()}/admin/settings`);
    return handleResponse<Settings>(res);
  },

  async updateAdminSettings(settings: Partial<Settings>): Promise<Settings> {
    const res = await authFetch(`${getApiBaseUrl()}/admin/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(settings)
    });
    return handleResponse<Settings>(res);
  },

  async testAdminPaths(paths: {
    ytdlp_path?: string;
    ffmpeg_path?: string;
    node_path?: string;
  }): Promise<TestPathsResult> {
    const res = await authFetch(`${getApiBaseUrl()}/admin/test-paths`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(paths)
    });
    return handleResponse<TestPathsResult>(res);
  },

  async getAdminSystemStatus(): Promise<SystemStatus> {
    const res = await authFetch(`${getApiBaseUrl()}/admin/system/status`);
    return handleResponse<SystemStatus>(res);
  },

  // Clip Cutter Endpoints
  async validateClip(data: ClipCreateRequest): Promise<ClipEstimateResponse> {
    const res = await authFetch(`${getApiBaseUrl()}/clips/validate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
    });
    return handleResponse<ClipEstimateResponse>(res);
  },

  async createClip(data: ClipCreateRequest): Promise<DownloadItem> {
    const res = await authFetch(`${getApiBaseUrl()}/clips/cut`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
    });
    return handleResponse<DownloadItem>(res);
  },

  // Google Drive Integration Endpoints
  async getGoogleDriveStatus(): Promise<GoogleDriveStatus> {
    const res = await authFetch(`${getApiBaseUrl()}/google-drive/status`);
    return handleResponse<GoogleDriveStatus>(res);
  },

  async configureGoogleDriveClient(data: {
    client_id?: string;
    client_secret?: string;
    client_secret_json?: string;
  }): Promise<{ configured: boolean; client_id_masked: string; source: string }> {
    const res = await authFetch(`${getApiBaseUrl()}/google-drive/client-config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
    });
    return handleResponse(res);
  },

  async startGoogleDriveOAuth(): Promise<{ auth_url: string; state: string; redirect_uri: string }> {
    const res = await authFetch(`${getApiBaseUrl()}/google-drive/oauth/start`);
    return handleResponse(res);
  },

  async disconnectGoogleDrive(): Promise<{ success: boolean; disconnected: boolean }> {
    const res = await authFetch(`${getApiBaseUrl()}/google-drive/disconnect`, {
      method: 'POST'
    });
    return handleResponse(res);
  },

  async listGoogleDriveFolders(parentId = 'root', search?: string): Promise<GoogleDriveFolderListResponse> {
    const params = new URLSearchParams({ parent_id: parentId });
    if (search && search.trim()) params.set('search', search.trim());
    const res = await authFetch(`${getApiBaseUrl()}/google-drive/folders?${params.toString()}`);
    return handleResponse<GoogleDriveFolderListResponse>(res);
  },

  async createGoogleDriveFolder(name: string, parentId = 'root'): Promise<{ id: string; name: string; parents: string[] }> {
    const res = await authFetch(`${getApiBaseUrl()}/google-drive/folders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, parent_id: parentId })
    });
    return handleResponse(res);
  },

  async checkGoogleDriveDuplicate(downloadId: string, folderId = 'root'): Promise<GoogleDriveDuplicateCheck> {
    const params = new URLSearchParams({ download_id: downloadId, folder_id: folderId });
    const res = await authFetch(`${getApiBaseUrl()}/google-drive/check-duplicate?${params.toString()}`);
    return handleResponse<GoogleDriveDuplicateCheck>(res);
  },

  async startGoogleDriveUpload(data: {
    download_id: string;
    folder_id: string;
    folder_name: string;
    conflict_mode?: 'keep_both' | 'overwrite' | 'rename';
    chunk_size_mb?: number | null;
  }): Promise<GoogleDriveUploadItem> {
    const res = await authFetch(`${getApiBaseUrl()}/google-drive/upload`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
    });
    return handleResponse<GoogleDriveUploadItem>(res);
  },

  async listGoogleDriveUploads(limit = 100): Promise<GoogleDriveUploadItem[]> {
    const res = await authFetch(`${getApiBaseUrl()}/google-drive/uploads?limit=${limit}`);
    return handleResponse<GoogleDriveUploadItem[]>(res);
  },

  async cancelGoogleDriveUpload(uploadId: string): Promise<{ success: boolean; id: string; status: string }> {
    const res = await authFetch(`${getApiBaseUrl()}/google-drive/uploads/${uploadId}/cancel`, {
      method: 'POST'
    });
    return handleResponse(res);
  },

  async retryGoogleDriveUpload(uploadId: string): Promise<GoogleDriveUploadItem> {
    const res = await authFetch(`${getApiBaseUrl()}/google-drive/uploads/${uploadId}/retry`, {
      method: 'POST'
    });
    return handleResponse<GoogleDriveUploadItem>(res);
  },

  async verifyGoogleDriveUpload(uploadId: string): Promise<GoogleDriveUploadItem> {
    const res = await authFetch(`${getApiBaseUrl()}/google-drive/uploads/${uploadId}/verify`, {
      method: 'POST'
    });
    return handleResponse<GoogleDriveUploadItem>(res);
  }
};
