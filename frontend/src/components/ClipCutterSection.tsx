import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  AlertCircle,
  Check,
  ChevronLeft,
  ChevronRight,
  Pause,
  Play,
  Scissors,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { VideoFormat, VideoMetadata, VideoResolution } from '../types/savo';
import {
  computeClipDuration,
  estimateFileSizeMB,
  extractYouTubeVideoId,
  formatDuration,
  formatFileSize,
  parseDurationInput,
} from '../utils/mediaParser';
import { resolveMediaUrl, savoApi, type BackendLocalClipSource } from '../services/savoApi';
import { MOCK_VIDEO_CATALOG } from '../data/mockCatalog';
import { LiquidSegmentedControl } from './LiquidSegmentedControl';

const CUTTER_FORMAT_OPTIONS: Array<{
  value: VideoFormat;
  label: string;
  mono: boolean;
}> = [
  { value: 'MP4', label: 'MP4', mono: true },
  { value: 'MKV', label: 'MKV', mono: true },
  { value: 'WebM', label: 'WebM', mono: true },
];

type YTPlayerLike = {
  playVideo: () => void;
  pauseVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead?: boolean) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  mute: () => void;
  unMute: () => void;
  isMuted: () => boolean;
  setVolume: (vol: number) => void;
  destroy: () => void;
};

let ytApiPromise: Promise<void> | null = null;
function loadYouTubeApi(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  const win = window as unknown as {
    YT?: { Player?: new (el: HTMLElement, opts: Record<string, unknown>) => YTPlayerLike };
    onYouTubeIframeAPIReady?: () => void;
  };
  if (win.YT?.Player) return Promise.resolve();
  if (ytApiPromise) return ytApiPromise;

  ytApiPromise = new Promise<void>((resolve, reject) => {
    const existing = document.getElementById('youtube-iframe-api');
    const timeout = window.setTimeout(() => {
      ytApiPromise = null;
      reject(new Error('YouTube preview player timed out while loading.'));
    }, 12000);

    const prev = win.onYouTubeIframeAPIReady;
    win.onYouTubeIframeAPIReady = () => {
      window.clearTimeout(timeout);
      if (typeof prev === 'function') prev();
      resolve();
    };

    if (!existing) {
      const tag = document.createElement('script');
      tag.id = 'youtube-iframe-api';
      tag.src = 'https://www.youtube.com/iframe_api';
      tag.onerror = () => {
        window.clearTimeout(timeout);
        ytApiPromise = null;
        reject(new Error('Could not load YouTube IFrame API.'));
      };
      document.head.appendChild(tag);
    }
  });
  return ytApiPromise;
}

function TimestampStepButton({
  direction,
  label,
  disabled,
  onStep,
}: {
  direction: 'left' | 'right';
  label: string;
  disabled: boolean;
  onStep: () => void;
}) {
  const stepRef = useRef(onStep);
  stepRef.current = onStep;
  const delayRef = useRef<number | null>(null);
  const repeatRef = useRef<number | null>(null);

  const stopHold = useCallback(() => {
    if (delayRef.current !== null) {
      window.clearTimeout(delayRef.current);
      delayRef.current = null;
    }
    if (repeatRef.current !== null) {
      window.clearInterval(repeatRef.current);
      repeatRef.current = null;
    }
  }, []);

  useEffect(() => stopHold, [stopHold]);

  useEffect(() => {
    if (disabled) stopHold();
  }, [disabled, stopHold]);

  const startHold = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (disabled || e.button !== 0) return;
    e.preventDefault();
    stepRef.current();
    stopHold();
    delayRef.current = window.setTimeout(() => {
      repeatRef.current = window.setInterval(() => {
        stepRef.current();
      }, 80);
    }, 360);
  };

  return (
    <button
      type="button"
      aria-label={label}
      title={`${label} (hold to repeat)`}
      disabled={disabled}
      onPointerDown={startHold}
      onPointerUp={stopHold}
      onPointerLeave={stopHold}
      onPointerCancel={stopHold}
      onBlur={stopHold}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          if (!disabled) stepRef.current();
        }
      }}
      className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md border border-transparent bg-transparent transition-colors hover:border-white/15 hover:bg-white/10 active:scale-95 focus-visible:border-[var(--savo-accent)]/50 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-30"
      style={{ color: 'var(--savo-accent)' }}
    >
      {direction === 'left' ? (
        <ChevronLeft className="h-3 w-3" strokeWidth={2.25} />
      ) : (
        <ChevronRight className="h-3 w-3" strokeWidth={2.25} />
      )}
    </button>
  );
}

interface ClipCutterSectionProps {
  activeVideo: VideoMetadata | null;
  reduceMotion?: boolean;
  historyVersion?: number;
  onExportClip: (params: {
    video: VideoMetadata;
    startSec: number;
    endSec: number;
    resolution: VideoResolution;
    format: VideoFormat;
    sizeMB: number;
  }) => void | boolean | Promise<boolean | void>;
  onActualDurationDetected?: (videoId: string, durationSec: number) => void;
}

export function ClipCutterSection({
  activeVideo,
  reduceMotion = false,
  historyVersion = 0,
  onExportClip,
  onActualDurationDetected,
}: ClipCutterSectionProps) {
  const video = activeVideo ?? MOCK_VIDEO_CATALOG[0];
  const isRealVideo = Boolean(activeVideo);
  const youtubeVideoId = useMemo(
    () => (isRealVideo ? extractYouTubeVideoId(video.url) : null),
    [isRealVideo, video.url],
  );

  // Local downloaded source check (takes priority over YouTube embed)
  const [localChecked, setLocalChecked] = useState(false);
  const [localSource, setLocalSource] = useState<BackendLocalClipSource | null>(null);
  const [useTranscodeProxy, setUseTranscodeProxy] = useState(false);
  const [filmstripFailed, setFilmstripFailed] = useState(false);

  const hasLocalVideo = Boolean(localSource?.available && localSource.stream_url);
  const activeLocalUrl = hasLocalVideo
    ? useTranscodeProxy && localSource?.transcode_url
      ? resolveMediaUrl(localSource.transcode_url)
      : localSource?.stream_url
        ? resolveMediaUrl(localSource.stream_url)
        : null
    : null;

  // Actual duration reported by local <video> / ffprobe / YouTube player takes precedence over metadata
  const [playerDurationSec, setPlayerDurationSec] = useState<number | null>(null);
  const effectiveDurationSec = useMemo(() => {
    const candidates = [playerDurationSec, localSource?.duration, video.durationSec];
    for (const c of candidates) {
      if (typeof c === 'number' && Number.isFinite(c) && c > 0) {
        return Math.floor(c);
      }
    }
    return 0;
  }, [playerDurationSec, localSource?.duration, video.durationSec]);

  const initialRange = useMemo(() => {
    const dur = Math.max(0, Math.floor(video.durationSec));
    return {
      start: 0,
      end: dur > 0 ? Math.min(30, dur) : 0,
    };
  }, [video.id]);

  const [startSec, setStartSec] = useState(initialRange.start);
  const [endSec, setEndSec] = useState(initialRange.end);
  const [startInput, setStartInput] = useState(() => formatDuration(initialRange.start));
  const [endInput, setEndInput] = useState(() => formatDuration(initialRange.end));
  const [isEditingStart, setIsEditingStart] = useState(false);
  const [isEditingEnd, setIsEditingEnd] = useState(false);
  const [resolution, setResolution] = useState<VideoResolution>(
    video.availableResolutions[0],
  );
  const [format, setFormat] = useState<VideoFormat>('MP4');
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [playheadSec, setPlayheadSec] = useState(initialRange.start);
  const [exported, setExported] = useState(false);
  const [previewReady, setPreviewReady] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const playerHostRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<YTPlayerLike | null>(null);
  const cancelStartEditRef = useRef(false);
  const cancelEndEditRef = useRef(false);
  const trimRef = useRef({ start: startSec, end: endSec, duration: effectiveDurationSec });
  trimRef.current = { start: startSec, end: endSec, duration: effectiveDurationSec };
  const onActualDurationRef = useRef(onActualDurationDetected);
  onActualDurationRef.current = onActualDurationDetected;
  const videoIdRef = useRef(video.id);
  videoIdRef.current = video.id;

  // Reset trim state whenever the selected video changes
  useEffect(() => {
    const dur = Math.max(0, Math.floor(video.durationSec));
    const nextEnd = dur > 0 ? Math.min(30, dur) : 0;
    setPlayerDurationSec(null);
    setLocalChecked(false);
    setLocalSource(null);
    setUseTranscodeProxy(false);
    setFilmstripFailed(false);
    setStartSec(0);
    setEndSec(nextEnd);
    setStartInput(formatDuration(0));
    setEndInput(formatDuration(nextEnd));
    setIsEditingStart(false);
    setIsEditingEnd(false);
    setPlayheadSec(0);
    setResolution(video.availableResolutions[0]);
    setIsPlaying(false);
    setExported(false);
    setPreviewError(null);
    setPreviewReady(false);
  }, [video.id]);

  // Check backend for a completed local download matching this video URL
  useEffect(() => {
    if (!isRealVideo || !video.url) {
      setLocalChecked(true);
      setLocalSource(null);
      return;
    }

    let cancelled = false;
    savoApi
      .getLocalClipSource(video.url)
      .then((res) => {
        if (cancelled) return;
        setLocalSource(res?.available ? res : null);
        setUseTranscodeProxy(Boolean(res?.available && res.needs_preview_transcode));
        setFilmstripFailed(false);
        setLocalChecked(true);
        if (res?.available && typeof res.duration === 'number' && res.duration > 0) {
          const floored = Math.floor(res.duration);
          setPlayerDurationSec(floored);
          setPreviewError(null);
          onActualDurationRef.current?.(videoIdRef.current, floored);
        }
      })
      .catch(() => {
        if (cancelled) return;
        setLocalSource(null);
        setLocalChecked(true);
      });

    return () => {
      cancelled = true;
    };
  }, [isRealVideo, video.url, historyVersion]);

  // Clamp start/end strictly inside authoritative effectiveDurationSec whenever it updates
  useEffect(() => {
    if (effectiveDurationSec <= 0) return;
    setEndSec((prevEnd) =>
      Math.min(
        effectiveDurationSec,
        Math.max(1, prevEnd || Math.min(30, effectiveDurationSec)),
      ),
    );
    setStartSec((prevStart) => Math.min(prevStart, Math.max(0, effectiveDurationSec - 1)));
    setPlayheadSec((prev) => Math.min(prev, effectiveDurationSec));
  }, [effectiveDurationSec]);

  // Keep editable timestamp inputs in sync when sliders or duration change (unless user is typing)
  useEffect(() => {
    if (!isEditingStart) {
      setStartInput(formatDuration(startSec));
    }
  }, [startSec, isEditingStart]);

  useEffect(() => {
    if (!isEditingEnd) {
      setEndInput(formatDuration(endSec));
    }
  }, [endSec, isEditingEnd]);

  // Mount YouTube IFrame Player ONLY as fallback when no local downloaded video is available
  useEffect(() => {
    if (!localChecked || hasLocalVideo || !youtubeVideoId || !playerHostRef.current) {
      if (!hasLocalVideo) setPreviewReady(false);
      return;
    }

    let cancelled = false;
    setPreviewReady(false);
    setPreviewError(null);

    const mountNode = document.createElement('div');
    mountNode.className = 'h-full w-full';
    playerHostRef.current.innerHTML = '';
    playerHostRef.current.appendChild(mountNode);

    const syncPlayerDuration = (p: YTPlayerLike) => {
      try {
        const d = p.getDuration();
        if (typeof d === 'number' && Number.isFinite(d) && d > 0) {
          const floored = Math.floor(d);
          setPlayerDurationSec(floored);
          onActualDurationRef.current?.(videoIdRef.current, floored);
        }
      } catch {
        // Ignore transient player state errors
      }
    };

    loadYouTubeApi()
      .then(() => {
        if (cancelled) return;
        const win = window as unknown as {
          YT: { Player: new (el: HTMLElement, opts: Record<string, unknown>) => YTPlayerLike };
        };
        const player = new win.YT.Player(mountNode, {
          videoId: youtubeVideoId,
          width: '100%',
          height: '100%',
          playerVars: {
            autoplay: 0,
            controls: 0,
            modestbranding: 1,
            rel: 0,
            playsinline: 1,
            enablejsapi: 1,
            origin: window.location.origin,
          },
          events: {
            onReady: (evt: { target: YTPlayerLike }) => {
              if (cancelled) return;
              playerRef.current = evt.target;
              setPreviewReady(true);
              setPreviewError(null);
              syncPlayerDuration(evt.target);
            },
            onStateChange: (evt: { data: number; target: YTPlayerLike }) => {
              if (cancelled) return;
              if (evt.data === 1) {
                setIsPlaying(true);
                syncPlayerDuration(evt.target);
              } else if (evt.data === 2 || evt.data === 0) {
                setIsPlaying(false);
                if (evt.data === 0) {
                  setPlayheadSec(trimRef.current.end);
                }
              }
            },
            onError: (evt: { data: number }) => {
              if (cancelled) return;
              setIsPlaying(false);
              setPreviewReady(false);
              const code = evt?.data;
              if (code === 101 || code === 150) {
                setPreviewError(
                  'Embedding disabled by owner — download this video to preview locally.',
                );
              } else if (code === 100) {
                setPreviewError('Video unavailable or private.');
              } else {
                setPreviewError('Preview unavailable — download this video to preview locally.');
              }
            },
          },
        });
        playerRef.current = player;
      })
      .catch((err) => {
        if (cancelled) return;
        setPreviewReady(false);
        setPreviewError(err instanceof Error ? err.message : 'Preview unavailable.');
      });

    return () => {
      cancelled = true;
      const p = playerRef.current;
      playerRef.current = null;
      if (p && typeof p.destroy === 'function') {
        try {
          p.destroy();
        } catch {
          // Ignore teardown errors
        }
      }
      if (playerHostRef.current) {
        playerHostRef.current.innerHTML = '';
      }
    };
  }, [localChecked, hasLocalVideo, youtubeVideoId]);

  // YouTube fallback position sync (local <video> drives timeupdate natively)
  useEffect(() => {
    if (!isPlaying || hasLocalVideo) return;

    if (!playerRef.current || !previewReady) {
      const timer = window.setInterval(() => {
        setPlayheadSec((prev) => {
          if (prev + 0.25 >= endSec) {
            setIsPlaying(false);
            return startSec;
          }
          return prev + 0.25;
        });
      }, 250);
      return () => window.clearInterval(timer);
    }

    const timer = window.setInterval(() => {
      const p = playerRef.current;
      if (!p || typeof p.getCurrentTime !== 'function') return;
      try {
        const cur = p.getCurrentTime();
        if (typeof cur === 'number' && Number.isFinite(cur)) {
          const d = p.getDuration();
          if (typeof d === 'number' && Number.isFinite(d) && d > 0) {
            const floored = Math.floor(d);
            if (floored !== trimRef.current.duration) {
              setPlayerDurationSec(floored);
            }
          }
          if (cur >= trimRef.current.end) {
            p.pauseVideo();
            p.seekTo(trimRef.current.end, true);
            setPlayheadSec(trimRef.current.end);
            setIsPlaying(false);
          } else {
            setPlayheadSec(cur);
          }
        }
      } catch {
        // Ignore transient player errors
      }
    }, 150);

    return () => window.clearInterval(timer);
  }, [isPlaying, hasLocalVideo, previewReady, startSec, endSec]);

  const seekTo = useCallback(
    (targetSec: number) => {
      const clamped = Math.max(0, Math.min(effectiveDurationSec, targetSec));
      setPlayheadSec(clamped);

      if (hasLocalVideo && localVideoRef.current) {
        try {
          localVideoRef.current.currentTime = clamped;
        } catch {
          // Ignore seek before metadata loaded
        }
        return;
      }

      const p = playerRef.current;
      if (p && previewReady && typeof p.seekTo === 'function') {
        try {
          p.seekTo(clamped, true);
        } catch {
          // Ignore seek while buffering
        }
      }
    },
    [effectiveDurationSec, hasLocalVideo, previewReady],
  );

  const handleTogglePlay = () => {
    if (hasLocalVideo && localVideoRef.current) {
      const el = localVideoRef.current;
      if (isPlaying) {
        el.pause();
        setIsPlaying(false);
      } else {
        if (el.currentTime < startSec || el.currentTime >= endSec - 0.25) {
          el.currentTime = startSec;
          setPlayheadSec(startSec);
        }
        void el.play().catch(() => {
          setPreviewError('Could not start local video playback.');
        });
      }
      return;
    }

    const p = playerRef.current;
    if (!previewReady || !p) {
      setIsPlaying((prev) => !prev);
      return;
    }

    try {
      if (isPlaying) {
        p.pauseVideo();
        setIsPlaying(false);
      } else {
        if (playheadSec < startSec || playheadSec >= endSec - 0.3) {
          p.seekTo(startSec, true);
          setPlayheadSec(startSec);
        }
        p.playVideo();
        setIsPlaying(true);
      }
    } catch {
      setPreviewError('Could not start preview playback.');
    }
  };

  const handleToggleMute = () => {
    const nextMuted = !isMuted;
    setIsMuted(nextMuted);
    if (hasLocalVideo && localVideoRef.current) {
      localVideoRef.current.muted = nextMuted;
      return;
    }
    const p = playerRef.current;
    if (p && previewReady) {
      try {
        if (nextMuted) p.mute();
        else {
          p.unMute();
          p.setVolume(100);
        }
      } catch {
        // Ignore
      }
    }
  };

  const handleLocalVideoError = () => {
    if (!useTranscodeProxy && localSource?.transcode_url) {
      // Retry automatically with server-side H.264/AAC preview proxy (original untouched)
      setPreviewReady(false);
      setUseTranscodeProxy(true);
      setPreviewError(null);
      return;
    }
    setIsPlaying(false);
    setPreviewReady(false);
    setPreviewError('Unable to decode local video preview in this browser.');
  };

  const clipLen = useMemo(
    () => computeClipDuration(startSec, endSec, effectiveDurationSec),
    [startSec, endSec, effectiveDurationSec],
  );

  const estimatedMB = useMemo(
    () =>
      estimateFileSizeMB({
        durationSec: Math.max(1, clipLen),
        mode: 'video',
        resolution,
        videoFormat: format,
        audioFormat: 'FLAC',
      }),
    [clipLen, resolution, format],
  );

  const safeDenom = Math.max(1, effectiveDurationSec);
  const startPct = Math.max(0, Math.min(100, (startSec / safeDenom) * 100));
  const endPct = Math.max(startPct, Math.min(100, (endSec / safeDenom) * 100));
  const playheadPct = Math.max(0, Math.min(100, (playheadSec / safeDenom) * 100));

  const handleStartChange = (next: number) => {
    const minGap = effectiveDurationSec > 1 ? 1 : 0;
    const clamped = Math.max(0, Math.min(next, Math.max(0, endSec - minGap)));
    setStartSec(clamped);
    seekTo(clamped);
    setExported(false);
  };

  const handleEndChange = (next: number) => {
    const minGap = effectiveDurationSec > 1 ? 1 : 0;
    const clamped = Math.min(
      effectiveDurationSec,
      Math.max(next, Math.min(effectiveDurationSec, startSec + minGap)),
    );
    setEndSec(clamped);
    if (playheadSec > clamped) {
      seekTo(clamped);
    }
    setExported(false);
  };

  const commitStartInput = () => {
    setIsEditingStart(false);
    if (cancelStartEditRef.current) {
      cancelStartEditRef.current = false;
      setStartInput(formatDuration(startSec));
      return;
    }
    const parsed = parseDurationInput(startInput);
    if (parsed === null) {
      setStartInput(formatDuration(startSec));
      return;
    }
    const minGap = effectiveDurationSec > 1 ? 1 : 0;
    const clamped = Math.max(0, Math.min(parsed, Math.max(0, endSec - minGap)));
    handleStartChange(clamped);
    setStartInput(formatDuration(clamped));
  };

  const commitEndInput = () => {
    setIsEditingEnd(false);
    if (cancelEndEditRef.current) {
      cancelEndEditRef.current = false;
      setEndInput(formatDuration(endSec));
      return;
    }
    const parsed = parseDurationInput(endInput);
    if (parsed === null) {
      setEndInput(formatDuration(endSec));
      return;
    }
    const minGap = effectiveDurationSec > 1 ? 1 : 0;
    const clamped = Math.min(
      effectiveDurationSec,
      Math.max(parsed, Math.min(effectiveDurationSec, startSec + minGap)),
    );
    handleEndChange(clamped);
    setEndInput(formatDuration(clamped));
  };

  // Safe stale-closure-free steppers for click & press-and-hold arrow controls
  const stepStartBy = useCallback(
    (deltaSec: number) => {
      const { start, end, duration } = trimRef.current;
      const minGap = duration > 1 ? 1 : 0;
      const clamped = Math.max(0, Math.min(start + deltaSec, Math.max(0, end - minGap)));
      if (clamped === start) return;
      trimRef.current.start = clamped;
      setStartSec(clamped);
      setStartInput(formatDuration(clamped));
      seekTo(clamped);
      setExported(false);
    },
    [seekTo],
  );

  const stepEndBy = useCallback(
    (deltaSec: number) => {
      const { start, end, duration } = trimRef.current;
      const minGap = duration > 1 ? 1 : 0;
      const clamped = Math.min(
        duration,
        Math.max(end + deltaSec, Math.min(duration, start + minGap)),
      );
      if (clamped === end) return;
      trimRef.current.end = clamped;
      setEndSec(clamped);
      setEndInput(formatDuration(clamped));
      seekTo(clamped);
      setExported(false);
    },
    [seekTo],
  );

  const minTrimGap = effectiveDurationSec > 1 ? 1 : 0;

  const handleTimelineClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (effectiveDurationSec <= 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    seekTo(ratio * effectiveDurationSec);
  };

  const handleExport = async () => {
    const safeStart = Math.max(0, Math.min(startSec, effectiveDurationSec));
    const safeEnd = Math.max(safeStart, Math.min(endSec, effectiveDurationSec));
    const result = await onExportClip({
      video: { ...video, durationSec: effectiveDurationSec },
      startSec: safeStart,
      endSec: safeEnd,
      resolution,
      format,
      sizeMB: estimatedMB,
    });
    if (result !== false) {
      setExported(true);
    }
  };

  const sourceLabel = hasLocalVideo
    ? useTranscodeProxy
      ? 'Local Proxy'
      : 'Local Preview'
    : youtubeVideoId
      ? 'Stream Preview'
      : video.platformName;

  return (
    <section
      aria-label="Clip Cutter"
      className="mx-auto w-full max-w-[1440px] px-4 pb-10 pt-6 sm:px-8 lg:px-12"
    >
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
        className="mb-5 flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between"
      >
        <h1
          className="font-display text-2xl font-semibold tracking-tight sm:text-3xl"
          style={{ color: 'var(--savo-ink)' }}
        >
          Clip Cutter
        </h1>
        <p className="text-xs sm:text-sm" style={{ color: 'var(--savo-ink-muted)' }}>
          {video.platformName} · {sourceLabel} · {formatDuration(effectiveDurationSec)}
        </p>
      </motion.div>

      <div className="savo-glass savo-lg-track space-y-5 rounded-[28px] p-5 sm:p-6">
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="savo-media-frame relative max-h-[385px] overflow-hidden rounded-2xl bg-slate-950 aspect-video lg:col-span-8">
            {/* Primary source: Local downloaded video with HTTP Range seeking */}
            {hasLocalVideo && activeLocalUrl && (
              <video
                ref={localVideoRef}
                key={activeLocalUrl}
                src={activeLocalUrl}
                poster={video.thumbnail}
                playsInline
                preload="metadata"
                muted={isMuted}
                onLoadedMetadata={(e) => {
                  const d = e.currentTarget.duration;
                  if (Number.isFinite(d) && d > 0) {
                    const floored = Math.floor(d);
                    setPlayerDurationSec(floored);
                    onActualDurationRef.current?.(videoIdRef.current, floored);
                  }
                  setPreviewReady(true);
                  setPreviewError(null);
                  if (trimRef.current.start > 0 && trimRef.current.start < (d || 0)) {
                    e.currentTarget.currentTime = trimRef.current.start;
                  }
                }}
                onTimeUpdate={(e) => {
                  const cur = e.currentTarget.currentTime;
                  if (cur >= trimRef.current.end) {
                    e.currentTarget.pause();
                    e.currentTarget.currentTime = trimRef.current.end;
                    setPlayheadSec(trimRef.current.end);
                    setIsPlaying(false);
                  } else {
                    setPlayheadSec(cur);
                  }
                }}
                onPlay={() => setIsPlaying(true)}
                onPause={() => setIsPlaying(false)}
                onEnded={() => {
                  setIsPlaying(false);
                  setPlayheadSec(trimRef.current.end);
                }}
                onError={handleLocalVideoError}
                className="h-full w-full object-contain bg-black"
              />
            )}

            {/* Optional fallback: YouTube IFrame Player when no local file is downloaded */}
            {!hasLocalVideo && youtubeVideoId && (
              <div
                ref={playerHostRef}
                className={`absolute inset-0 h-full w-full ${previewReady && !previewError ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
              />
            )}

            {/* Poster thumbnail shown when idle/loading/embed unavailable */}
            {!hasLocalVideo && (!youtubeVideoId || !previewReady || previewError) && (
              <img
                src={video.thumbnail}
                alt={video.title}
                referrerPolicy="no-referrer"
                className="h-full w-full object-cover"
              />
            )}

            {previewError && (
              <div className="absolute left-4 right-4 top-4 flex items-center gap-2 rounded-xl bg-black/75 px-3 py-2 text-xs text-amber-200 backdrop-blur-md">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{previewError}</span>
              </div>
            )}

            <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-black/20" />
            <div className="absolute bottom-4 left-4 right-4 flex items-center justify-between gap-4">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleTogglePlay}
                  aria-label={isPlaying ? 'Pause clip preview' : 'Play clip preview'}
                  className="savo-btn-primary inline-flex h-11 w-11 items-center justify-center rounded-full"
                >
                  {isPlaying ? (
                    <Pause className="h-5 w-5" />
                  ) : (
                    <Play className="h-5 w-5 translate-x-[1px]" />
                  )}
                </button>
                {(hasLocalVideo || (youtubeVideoId && previewReady)) && (
                  <button
                    type="button"
                    onClick={handleToggleMute}
                    aria-label={isMuted ? 'Unmute preview' : 'Mute preview'}
                    className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-md transition hover:bg-black/75"
                  >
                    {isMuted ? (
                      <VolumeX className="h-4 w-4" />
                    ) : (
                      <Volume2 className="h-4 w-4" />
                    )}
                  </button>
                )}
              </div>
              <div className="text-right text-white">
                <p className="font-mono text-sm font-semibold tabular-nums">
                  {formatDuration(playheadSec)} / {formatDuration(effectiveDurationSec)}
                </p>
                <p className="text-xs text-slate-200/85 tabular-nums">
                  {formatDuration(startSec)} – {formatDuration(endSec)}
                </p>
              </div>
            </div>
          </div>

          <div className="flex flex-col justify-between gap-5 lg:col-span-4">
            <div className="space-y-5">
              <h2
                className="font-display text-lg font-semibold leading-snug"
                style={{ color: 'var(--savo-ink)' }}
              >
                {video.title}
              </h2>

              <div
                className="grid grid-cols-2 gap-4 py-4"
                style={{
                  borderTop: '1px solid var(--savo-divider)',
                  borderBottom: '1px solid var(--savo-divider)',
                }}
              >
                <div>
                  <span className="block text-xs" style={{ color: 'var(--savo-ink-muted)' }}>
                    Clip Length
                  </span>
                  <span
                    className="mt-1 block font-mono text-lg font-semibold tabular-nums"
                    style={{ color: 'var(--savo-accent)' }}
                  >
                    {formatDuration(clipLen)}
                  </span>
                </div>
                <div>
                  <span className="block text-xs" style={{ color: 'var(--savo-ink-muted)' }}>
                    Size
                  </span>
                  <span
                    className="mt-1 block font-mono text-lg font-semibold tabular-nums"
                    style={{ color: 'var(--savo-ink)' }}
                  >
                    {formatFileSize(estimatedMB)}
                  </span>
                </div>
              </div>

              <div>
                <span
                  className="mb-2 block text-xs font-medium"
                  style={{ color: 'var(--savo-ink-muted)' }}
                >
                  Resolution
                </span>
                <LiquidSegmentedControl
                  layoutId="cutter-resolution"
                  variant="classic"
                  options={video.availableResolutions.map((res) => ({
                    value: res,
                    label: res,
                    mono: true,
                  }))}
                  value={resolution}
                  onChange={(res) => {
                    setResolution(res);
                    setExported(false);
                  }}
                  ariaLabel="Clip resolution"
                  role="radiogroup"
                  compact
                  size="sm"
                  accentSelected
                  reduceMotion={reduceMotion}
                />
              </div>

              <div>
                <span
                  className="mb-2 block text-xs font-medium"
                  style={{ color: 'var(--savo-ink-muted)' }}
                >
                  Format
                </span>
                <LiquidSegmentedControl
                  layoutId="cutter-format"
                  variant="classic"
                  options={CUTTER_FORMAT_OPTIONS}
                  value={format}
                  onChange={(fmt) => {
                    setFormat(fmt);
                    setExported(false);
                  }}
                  ariaLabel="Clip format"
                  role="radiogroup"
                  fullWidth
                  compact
                  accentSelected
                  reduceMotion={reduceMotion}
                />
              </div>
            </div>

            <button
              type="button"
              onClick={handleExport}
              className="savo-btn-primary inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-2xl px-6 text-sm font-semibold"
            >
              {exported ? (
                <>
                  <Check className="h-4 w-4" />
                  <span>Clip Queued</span>
                </>
              ) : (
                <>
                  <Scissors className="h-4 w-4" />
                  <span>Export Clip</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Filmstrip Timeline (real FFmpeg frames when local media exists; click to seek) */}
        <div
          className="space-y-3 pt-4"
          style={{ borderTop: '1px solid var(--savo-divider)' }}
        >
          <div
            onClick={handleTimelineClick}
            role="slider"
            tabIndex={0}
            aria-label="Preview timeline"
            aria-valuemin={0}
            aria-valuemax={effectiveDurationSec}
            aria-valuenow={Math.round(playheadSec)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowLeft') seekTo(playheadSec - 5);
              if (e.key === 'ArrowRight') seekTo(playheadSec + 5);
            }}
            className="savo-media-frame relative h-14 w-full cursor-pointer overflow-hidden rounded-2xl bg-slate-900"
          >
            {hasLocalVideo && localSource?.filmstrip_url && !filmstripFailed ? (
              <img
                src={resolveMediaUrl(localSource.filmstrip_url)}
                alt=""
                aria-hidden="true"
                onError={() => setFilmstripFailed(true)}
                className="h-full w-full object-cover opacity-80"
              />
            ) : (
              <div className="grid h-full w-full grid-cols-8 opacity-70">
                {Array.from({ length: 8 }).map((_, idx) => (
                  <img
                    key={idx}
                    src={video.thumbnail}
                    alt=""
                    aria-hidden="true"
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover"
                  />
                ))}
              </div>
            )}
            <div
              className="pointer-events-none absolute inset-y-0 left-0 bg-slate-950/70"
              style={{ width: `${startPct}%` }}
            />
            <div
              className="pointer-events-none absolute inset-y-0 right-0 bg-slate-950/70"
              style={{ width: `${Math.max(0, 100 - endPct)}%` }}
            />
            <div
              className="pointer-events-none absolute inset-y-0 border-x-2 border-y"
              style={{
                left: `${startPct}%`,
                width: `${Math.max(0, endPct - startPct)}%`,
                borderColor: 'var(--savo-accent)',
                backgroundColor: 'rgba(56, 189, 248, 0.14)',
              }}
            />
            <div
              className="pointer-events-none absolute inset-y-0 w-[2px] bg-white shadow-[0_0_8px_rgba(255,255,255,0.85)]"
              style={{ left: `${playheadPct}%` }}
            />
          </div>

          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
            <div>
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <label
                  htmlFor="clip-start"
                  className="font-medium"
                  style={{ color: 'var(--savo-ink-secondary)' }}
                >
                  Start
                </label>
                <div className="flex items-center gap-0.5">
                  <TimestampStepButton
                    direction="left"
                    label="Decrease start time by 1 second"
                    disabled={startSec <= 0}
                    onStep={() => stepStartBy(-1)}
                  />
                  <input
                    type="text"
                    inputMode="numeric"
                    aria-label="Start timestamp"
                    title={`Format: ${effectiveDurationSec >= 3600 ? 'HH:MM:SS' : 'MM:SS'} (Enter to apply)`}
                    value={startInput}
                    onFocus={(e) => {
                      setIsEditingStart(true);
                      e.currentTarget.select();
                    }}
                    onChange={(e) => setStartInput(e.target.value)}
                    onBlur={commitStartInput}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.currentTarget.blur();
                      } else if (e.key === 'Escape') {
                        cancelStartEditRef.current = true;
                        e.currentTarget.blur();
                      }
                    }}
                    placeholder={effectiveDurationSec >= 3600 ? '0:00:00' : '00:00'}
                    className={`${effectiveDurationSec >= 3600 ? 'w-[4.75rem]' : 'w-[3.75rem]'} rounded-lg border border-transparent bg-transparent px-1 py-0.5 text-center font-mono text-xs font-medium tabular-nums transition-colors hover:bg-white/5 focus:border-[var(--savo-accent)]/50 focus:bg-white/10 focus:outline-none focus:ring-1 focus:ring-[var(--savo-accent)]/35`}
                    style={{ color: 'var(--savo-accent)' }}
                  />
                  <TimestampStepButton
                    direction="right"
                    label="Increase start time by 1 second"
                    disabled={startSec >= Math.max(0, endSec - minTrimGap)}
                    onStep={() => stepStartBy(1)}
                  />
                </div>
              </div>
              <input
                id="clip-start"
                type="range"
                min={0}
                max={effectiveDurationSec}
                value={startSec}
                onChange={(e) => handleStartChange(Number(e.target.value))}
                className="savo-range w-full"
              />
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <label
                  htmlFor="clip-end"
                  className="font-medium"
                  style={{ color: 'var(--savo-ink-secondary)' }}
                >
                  End
                </label>
                <div className="flex items-center gap-0.5">
                  <TimestampStepButton
                    direction="left"
                    label="Decrease end time by 1 second"
                    disabled={endSec <= Math.min(effectiveDurationSec, startSec + minTrimGap)}
                    onStep={() => stepEndBy(-1)}
                  />
                  <input
                    type="text"
                    inputMode="numeric"
                    aria-label="End timestamp"
                    title={`Format: ${effectiveDurationSec >= 3600 ? 'HH:MM:SS' : 'MM:SS'} (Enter to apply)`}
                    value={endInput}
                    onFocus={(e) => {
                      setIsEditingEnd(true);
                      e.currentTarget.select();
                    }}
                    onChange={(e) => setEndInput(e.target.value)}
                    onBlur={commitEndInput}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.currentTarget.blur();
                      } else if (e.key === 'Escape') {
                        cancelEndEditRef.current = true;
                        e.currentTarget.blur();
                      }
                    }}
                    placeholder={effectiveDurationSec >= 3600 ? '0:00:00' : '00:00'}
                    className={`${effectiveDurationSec >= 3600 ? 'w-[4.75rem]' : 'w-[3.75rem]'} rounded-lg border border-transparent bg-transparent px-1 py-0.5 text-center font-mono text-xs font-medium tabular-nums transition-colors hover:bg-white/5 focus:border-[var(--savo-accent)]/50 focus:bg-white/10 focus:outline-none focus:ring-1 focus:ring-[var(--savo-accent)]/35`}
                    style={{ color: 'var(--savo-accent)' }}
                  />
                  <TimestampStepButton
                    direction="right"
                    label="Increase end time by 1 second"
                    disabled={endSec >= effectiveDurationSec}
                    onStep={() => stepEndBy(1)}
                  />
                </div>
              </div>
              <input
                id="clip-end"
                type="range"
                min={0}
                max={effectiveDurationSec}
                value={endSec}
                onChange={(e) => handleEndChange(Number(e.target.value))}
                className="savo-range w-full"
              />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
