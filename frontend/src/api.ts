import {
  VideoMetadata,
  DownloadItem,
  Settings,
  TestPathsResult,
  SystemStatus,
  DownloadMode,
  AudioFormat
} from './types';

const API_BASE = '/api';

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
  async analyzeUrl(url: string): Promise<VideoMetadata> {
    const res = await fetch(`${API_BASE}/analyze`, {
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
    const res = await fetch(`${API_BASE}/downloads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
    });
    return handleResponse<DownloadItem>(res);
  },

  async getQueue(): Promise<DownloadItem[]> {
    const res = await fetch(`${API_BASE}/downloads`);
    return handleResponse<DownloadItem[]>(res);
  },

  async cancelDownload(id: string): Promise<{ success: boolean; id: string }> {
    const res = await fetch(`${API_BASE}/downloads/${id}/cancel`, {
      method: 'POST'
    });
    return handleResponse(res);
  },

  async retryDownload(id: string): Promise<{ success: boolean; id: string }> {
    const res = await fetch(`${API_BASE}/downloads/${id}/retry`, {
      method: 'POST'
    });
    return handleResponse(res);
  },

  async getHistory(limit = 50, offset = 0): Promise<DownloadItem[]> {
    const res = await fetch(`${API_BASE}/history?limit=${limit}&offset=${offset}`);
    return handleResponse<DownloadItem[]>(res);
  },

  async deleteHistoryItem(id: string, deleteFile = false): Promise<{ success: boolean; deleted_from_disk: boolean }> {
    const res = await fetch(`${API_BASE}/history/${id}?delete_file=${deleteFile}`, {
      method: 'DELETE'
    });
    return handleResponse(res);
  },

  async openDownloadFolder(id: string): Promise<{ success: boolean; path: string }> {
    const res = await fetch(`${API_BASE}/history/${id}/open-folder`, {
      method: 'POST'
    });
    return handleResponse(res);
  },

  async getSettings(): Promise<Settings> {
    const res = await fetch(`${API_BASE}/settings`);
    return handleResponse<Settings>(res);
  },

  async updateSettings(settings: Partial<Settings>): Promise<Settings> {
    const res = await fetch(`${API_BASE}/settings`, {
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
    const res = await fetch(`${API_BASE}/settings/test-paths`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(paths)
    });
    return handleResponse<TestPathsResult>(res);
  },

  async getSystemStatus(): Promise<SystemStatus> {
    const res = await fetch(`${API_BASE}/system/status`);
    return handleResponse<SystemStatus>(res);
  }
};
