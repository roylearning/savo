import type {
  AudioFormat,
  DownloadRecord,
  MediaMode,
  PlatformId,
  VideoFormat,
  VideoMetadata,
  VideoResolution,
} from '../types/savo';

export interface ParsedUrlResult {
  valid: boolean;
  normalizedUrl: string;
  platform: PlatformId;
  platformName: string;
  reason?: string;
}

const PLATFORM_RULES: Array<{
  id: PlatformId;
  name: string;
  hosts: string[];
}> = [
  { id: 'youtube', name: 'YouTube', hosts: ['youtube.com', 'youtu.be', 'music.youtube.com'] },
  { id: 'vimeo', name: 'Vimeo', hosts: ['vimeo.com', 'player.vimeo.com'] },
  { id: 'tiktok', name: 'TikTok', hosts: ['tiktok.com', 'vm.tiktok.com'] },
  { id: 'x', name: 'X', hosts: ['x.com', 'twitter.com'] },
  { id: 'instagram', name: 'Instagram', hosts: ['instagram.com', 'instagr.am'] },
  { id: 'twitch', name: 'Twitch', hosts: ['twitch.tv', 'clips.twitch.tv'] },
];

export function parseMediaUrl(rawInput: string): ParsedUrlResult {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return {
      valid: false,
      normalizedUrl: '',
      platform: 'unknown',
      platformName: 'Unknown',
      reason: 'Paste a video URL to begin analysis.',
    };
  }

  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return {
      valid: false,
      normalizedUrl: trimmed,
      platform: 'unknown',
      platformName: 'Unknown',
      reason: 'Enter a valid URL such as https://youtube.com/watch?v=...',
    };
  }

  if (!parsed.hostname.includes('.') || parsed.hostname.length < 4) {
    return {
      valid: false,
      normalizedUrl: trimmed,
      platform: 'unknown',
      platformName: 'Unknown',
      reason: 'Domain name looks incomplete.',
    };
  }

  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  const match = PLATFORM_RULES.find((rule) =>
    rule.hosts.some((h) => host === h || host.endsWith(`.${h}`)),
  );

  if (!match) {
    return {
      valid: true,
      normalizedUrl: parsed.toString(),
      platform: 'unknown',
      platformName: 'Direct Stream',
    };
  }

  return {
    valid: true,
    normalizedUrl: parsed.toString(),
    platform: match.id,
    platformName: match.name,
  };
}

export function extractYouTubeVideoId(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '');
    let id = '';
    if (host === 'youtu.be') {
      id = parsed.pathname.split('/').filter(Boolean)[0] ?? '';
    } else if (host === 'youtube.com' || host === 'music.youtube.com') {
      if (parsed.pathname === '/watch') {
        id = parsed.searchParams.get('v') ?? '';
      } else {
        const parts = parsed.pathname.split('/').filter(Boolean);
        if (['embed', 'shorts', 'live', 'v'].includes(parts[0] ?? '')) {
          id = parts[1] ?? '';
        }
      }
    } else {
      return null;
    }
    return /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

export function formatDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (hours > 0) {
    return `${hours}:${pad(mins)}:${pad(secs)}`;
  }
  return `${pad(mins)}:${pad(secs)}`;
}

export function parseDurationInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('-')) return null;

  // Plain integer seconds (e.g. "45", "90")
  if (/^\d+$/.test(trimmed)) {
    const val = Number.parseInt(trimmed, 10);
    return Number.isSafeInteger(val) && val >= 0 ? val : null;
  }

  // MM:SS (e.g. "01:30", "12:05")
  const mmss = trimmed.match(/^(\d{1,3}):(\d{1,2})$/);
  if (mmss) {
    const mins = Number.parseInt(mmss[1], 10);
    const secs = Number.parseInt(mmss[2], 10);
    if (secs >= 60) return null;
    return mins * 60 + secs;
  }

  // HH:MM:SS (e.g. "1:02:03", "01:15:30")
  const hhmmss = trimmed.match(/^(\d{1,3}):(\d{1,2}):(\d{1,2})$/);
  if (hhmmss) {
    const hours = Number.parseInt(hhmmss[1], 10);
    const mins = Number.parseInt(hhmmss[2], 10);
    const secs = Number.parseInt(hhmmss[3], 10);
    if (mins >= 60 || secs >= 60) return null;
    return hours * 3600 + mins * 60 + secs;
  }

  return null;
}

export function formatFileSize(sizeMB: number): string {
  if (sizeMB >= 1024) {
    return `${(sizeMB / 1024).toFixed(2)} GB`;
  }
  return `${Math.max(0.1, sizeMB).toFixed(sizeMB >= 100 ? 0 : 1)} MB`;
}

const VIDEO_MBPS: Record<VideoResolution, number> = {
  '4K': 28.5,
  '1440p': 14.2,
  '1080p': 7.8,
  '720p': 4.1,
  '480p': 1.9,
};

const FORMAT_FACTOR: Record<VideoFormat, number> = {
  MP4: 1.0,
  MKV: 1.06,
  WebM: 0.84,
};

const AUDIO_MBPS: Record<AudioFormat, number> = {
  WAV: 1.411,
  FLAC: 0.92,
  M4A: 0.256,
  MP3: 0.32,
};

export function estimateFileSizeMB(params: {
  durationSec: number;
  mode: MediaMode;
  resolution: VideoResolution;
  videoFormat: VideoFormat;
  audioFormat: AudioFormat;
}): number {
  const seconds = Math.max(1, params.durationSec);
  if (params.mode === 'audio') {
    const mbps = AUDIO_MBPS[params.audioFormat];
    return Number(((mbps * seconds) / 8).toFixed(1));
  }
  const mbps = VIDEO_MBPS[params.resolution] * FORMAT_FACTOR[params.videoFormat];
  return Number((((mbps + 0.256) * seconds) / 8).toFixed(1));
}

export function computeClipDuration(startSec: number, endSec: number, maxSec: number): number {
  const clampedStart = Math.max(0, Math.min(startSec, maxSec));
  const clampedEnd = Math.max(clampedStart, Math.min(endSec, maxSec));
  return Math.max(0, Math.floor(clampedEnd - clampedStart));
}

export function pickMockVideoForUrl(
  url: string,
  catalog: VideoMetadata[],
): VideoMetadata {
  const normalized = url.trim().toLowerCase();
  const exact = catalog.find((item) => item.url.toLowerCase() === normalized);
  if (exact) {
    return exact;
  }

  const parsed = parseMediaUrl(url);
  const byPlatform = catalog.filter((item) => item.platform === parsed.platform);
  const pool = byPlatform.length > 0 ? byPlatform : catalog;

  let hash = 0;
  for (let i = 0; i < normalized.length; i += 1) {
    hash = (hash * 31 + normalized.charCodeAt(i)) % 2147483647;
  }
  const chosen = pool[hash % pool.length];

  return {
    ...chosen,
    id: `${chosen.id}-${hash % 9999}`,
    url: parsed.normalizedUrl || url,
    platform: parsed.platform === 'unknown' ? chosen.platform : parsed.platform,
    platformName: parsed.platformName === 'Direct Stream' ? 'Direct Stream' : parsed.platformName,
  };
}

export function filterHistoryRecords(
  records: DownloadRecord[],
  query: string,
  filter: 'all' | 'video' | 'audio' | 'clip',
): DownloadRecord[] {
  const needle = query.trim().toLowerCase();
  return records.filter((item) => {
    const matchesFilter = filter === 'all' ? true : item.kind === filter;
    if (!matchesFilter) return false;
    if (!needle) return true;
    return (
      item.title.toLowerCase().includes(needle) ||
      item.platformName.toLowerCase().includes(needle) ||
      item.format.toLowerCase().includes(needle) ||
      item.qualityLabel.toLowerCase().includes(needle)
    );
  });
}

export function sanitizeFilename(title: string, ext: string): string {
  const cleaned = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return `${cleaned || 'savo-media'}.${ext.toLowerCase()}`;
}
