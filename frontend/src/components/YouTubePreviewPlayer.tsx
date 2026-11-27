import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  Play,
  Pause,
  RotateCcw,
  Square,
  AlertCircle,
  Loader2,
  Tv,
  Film,
  Clock,
  Sparkles,
  Info,
  Volume2,
  VolumeX,
  Volume1
} from 'lucide-react';

interface YouTubePreviewPlayerProps {
  videoId: string;
  startSeconds: number;
  endSeconds: number;
  durationFormatted: string;
  startFormatted: string;
  endFormatted: string;
  onPreviewActiveChange?: (active: boolean) => void;
}

export type PreviewStatus =
  | 'idle'
  | 'loading'
  | 'buffering'
  | 'playing'
  | 'paused'
  | 'completed'
  | 'unavailable';

// Global singleton loader for the YouTube IFrame API script
let isScriptLoading = false;
let isScriptLoaded = false;
const readyCallbacks: Array<() => void> = [];

export function loadYouTubeIframeAPI(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  if ((window as any).YT && (window as any).YT.Player) {
    isScriptLoaded = true;
    return Promise.resolve();
  }
  if (isScriptLoaded) return Promise.resolve();

  return new Promise((resolve) => {
    readyCallbacks.push(resolve);
    if (!isScriptLoading) {
      isScriptLoading = true;
      const existing = document.getElementById('youtube-iframe-api');
      if (!existing) {
        const tag = document.createElement('script');
        tag.id = 'youtube-iframe-api';
        tag.src = 'https://www.youtube.com/iframe_api';
        document.head.appendChild(tag);
      }
      const prevCallback = (window as any).onYouTubeIframeAPIReady;
      (window as any).onYouTubeIframeAPIReady = () => {
        isScriptLoaded = true;
        isScriptLoading = false;
        if (typeof prevCallback === 'function') prevCallback();
        while (readyCallbacks.length > 0) {
          const cb = readyCallbacks.shift();
          if (cb) cb();
        }
      };
    }
  });
}

export const YouTubePreviewPlayer: React.FC<YouTubePreviewPlayerProps> = ({
  videoId,
  startSeconds,
  endSeconds,
  durationFormatted,
  startFormatted,
  endFormatted,
  onPreviewActiveChange
}) => {
  // Stable container ID per videoId
  const containerId = useRef(`yt-player-${Math.random().toString(36).substring(2, 9)}`);
  const playerRef = useRef<any>(null);
  const monitorIntervalRef = useRef<any>(null);

  const [status, setStatus] = useState<PreviewStatus>('idle');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [currentTimeSec, setCurrentTimeSec] = useState<number>(startSeconds);
  const [isPlayerInitialized, setIsPlayerInitialized] = useState<boolean>(false);

  // Audio State & Preferences (defaults to 100% volume, unmuted)
  const [volume, setVolume] = useState<number>(100);
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [isAutoplayMuted, setIsAutoplayMuted] = useState<boolean>(false);
  const volumeRef = useRef<number>(100);
  const userExplicitlyMutedRef = useRef<boolean>(false);

  // Diagnostic State for real-world inspection
  const [diagnosticLog, setDiagnosticLog] = useState<string[]>([]);
  const logDiagnostic = useCallback((msg: string) => {
    const timestamp = new Date().toISOString().substring(11, 19);
    console.log(`[YouTubePreview] ${msg}`);
    setDiagnosticLog((prev) => [...prev.slice(-6), `${timestamp} ${msg}`]);
  }, []);

  // Track the timestamp range that the player is currently previewing
  const activeRangeRef = useRef<{ start: number; end: number }>({
    start: startSeconds,
    end: endSeconds
  });

  const isRangeStale =
    isPlayerInitialized &&
    (activeRangeRef.current.start !== startSeconds || activeRangeRef.current.end !== endSeconds);

  // Clean up position monitoring loop
  const stopPositionMonitoring = useCallback(() => {
    if (monitorIntervalRef.current) {
      clearInterval(monitorIntervalRef.current);
      monitorIntervalRef.current = null;
    }
  }, []);

  // Formatter for elapsed player seconds
  const formatSeconds = (sec: number) => {
    const s = Math.max(0, Math.floor(sec));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const rem = s % 60;
    const pad = (n: number) => n.toString().padStart(2, '0');
    return h > 0 ? `${pad(h)}:${pad(m)}:${pad(rem)}` : `${pad(m)}:${pad(rem)}`;
  };

  // Safely applies volume and unmute settings to player
  const applyAudioSettings = useCallback((player: any) => {
    if (!player) return;
    try {
      if (userExplicitlyMutedRef.current) {
        if (typeof player.mute === 'function') player.mute();
        logDiagnostic('Applied: muted by user preference');
      } else {
        if (typeof player.unMute === 'function') player.unMute();
        if (typeof player.setVolume === 'function') player.setVolume(volumeRef.current);
        logDiagnostic(`Applied unMute + setVolume(${volumeRef.current})`);
      }

      if (typeof player.isMuted === 'function') {
        const muted = player.isMuted();
        setIsMuted(muted);
        setIsAutoplayMuted(muted && !userExplicitlyMutedRef.current);
        const actualVol = typeof player.getVolume === 'function' ? player.getVolume() : 'unknown';
        logDiagnostic(`State: isMuted=${muted}, volume=${actualVol}`);
      }
    } catch (e: any) {
      logDiagnostic(`Audio setting error: ${e.message}`);
    }
  }, [logDiagnostic]);

  // Start continuous position polling while playing to enforce exact end timestamp stop
  const startPositionMonitoring = useCallback(() => {
    stopPositionMonitoring();

    monitorIntervalRef.current = setInterval(() => {
      if (!playerRef.current || typeof playerRef.current.getCurrentTime !== 'function') {
        return;
      }

      try {
        const cur = playerRef.current.getCurrentTime();
        setCurrentTimeSec(cur);

        // Check if player muted state changed or was policy-muted
        if (typeof playerRef.current.isMuted === 'function') {
          const muted = playerRef.current.isMuted();
          setIsMuted(muted);
          setIsAutoplayMuted(muted && !userExplicitlyMutedRef.current);
        }

        // Automatic stop when current playback reaches or passes the target end boundary
        if (cur >= activeRangeRef.current.end) {
          playerRef.current.pauseVideo();
          setStatus('completed');
          stopPositionMonitoring();
          logDiagnostic(`Reached end timestamp (${activeRangeRef.current.end}s), stopped.`);
          if (onPreviewActiveChange) onPreviewActiveChange(false);
        }
      } catch {
        // Player might be re-buffering or detached
      }
    }, 100);
  }, [stopPositionMonitoring, onPreviewActiveChange, logDiagnostic]);

  // Pre-load YouTube API immediately on mount so it's cached before the user clicks
  useEffect(() => {
    loadYouTubeIframeAPI()
      .then(() => {
        logDiagnostic('YouTube IFrame API loaded and ready');
      })
      .catch((err) => {
        logDiagnostic(`API pre-load failed: ${err.message}`);
      });
  }, [logDiagnostic]);

  // Clean up player on unmount
  useEffect(() => {
    return () => {
      stopPositionMonitoring();
      if (playerRef.current && typeof playerRef.current.destroy === 'function') {
        try {
          playerRef.current.destroy();
        } catch {
          // Ignore destruction exceptions
        }
        playerRef.current = null;
      }
    };
  }, [stopPositionMonitoring]);

  // If videoId changes, reset player instance
  useEffect(() => {
    stopPositionMonitoring();
    if (playerRef.current && typeof playerRef.current.destroy === 'function') {
      try {
        playerRef.current.destroy();
      } catch {
        // Ignore
      }
      playerRef.current = null;
    }
    setIsPlayerInitialized(false);
    setStatus('idle');
    setErrorMessage(null);
    setCurrentTimeSec(startSeconds);
    activeRangeRef.current = { start: startSeconds, end: endSeconds };
  }, [videoId, startSeconds, endSeconds, stopPositionMonitoring]);

  // Helper to ensure iframe has all necessary permissions for audio/video playback
  const configureIframePermissions = useCallback(() => {
    try {
      const iframe = document.getElementById(containerId.current) as HTMLIFrameElement;
      if (iframe && iframe.tagName === 'IFRAME') {
        iframe.setAttribute(
          'allow',
          'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share'
        );
      }
    } catch {
      // Ignore
    }
  }, []);

  // Initialize and play preview
  const handleStartPreview = async () => {
    if (!videoId) return;

    setErrorMessage(null);
    setStatus('loading');
    activeRangeRef.current = { start: startSeconds, end: endSeconds };
    setCurrentTimeSec(startSeconds);
    logDiagnostic(`Starting preview: ${startSeconds}s to ${endSeconds}s`);

    try {
      await loadYouTubeIframeAPI();

      const YT = (window as any).YT;
      if (!YT || !YT.Player) {
        throw new Error('YouTube IFrame API failed to load.');
      }

      // If player already exists, seek, configure audio, and play directly
      if (playerRef.current && typeof playerRef.current.seekTo === 'function') {
        configureIframePermissions();
        applyAudioSettings(playerRef.current);
        playerRef.current.seekTo(startSeconds, true);
        playerRef.current.playVideo();
        setStatus('playing');
        startPositionMonitoring();
        if (onPreviewActiveChange) onPreviewActiveChange(true);
        return;
      }

      // Create new YouTube player instance
      playerRef.current = new YT.Player(containerId.current, {
        videoId: videoId,
        width: '100%',
        height: '100%',
        playerVars: {
          autoplay: 1,
          start: Math.floor(startSeconds),
          end: Math.ceil(endSeconds),
          controls: 1,
          modestbranding: 1,
          rel: 0,
          enablejsapi: 1,
          origin: typeof window !== 'undefined' ? window.location.origin : undefined
        },
        events: {
          onReady: (event: any) => {
            setIsPlayerInitialized(true);
            configureIframePermissions();
            logDiagnostic('onReady event received');

            try {
              // Explicitly unmute and set initial volume preference (100%)
              applyAudioSettings(event.target);
              event.target.seekTo(startSeconds, true);
              event.target.playVideo();
              setStatus('playing');
              startPositionMonitoring();
              if (onPreviewActiveChange) onPreviewActiveChange(true);

              // Double-check mute status after initial frame to detect browser policy override
              setTimeout(() => {
                if (event.target && typeof event.target.isMuted === 'function') {
                  const muted = event.target.isMuted();
                  setIsMuted(muted);
                  setIsAutoplayMuted(muted && !userExplicitlyMutedRef.current);
                  logDiagnostic(`Post-start verification: isMuted=${muted}`);
                }
              }, 400);
            } catch (err: any) {
              logDiagnostic(`onReady play error: ${err.message}`);
              setStatus('paused');
            }
          },
          onStateChange: (event: any) => {
            const state = event.data;
            logDiagnostic(`onStateChange: ${state}`);
            // YT.PlayerState: -1 (unstarted), 0 (ended), 1 (playing), 2 (paused), 3 (buffering), 5 (video cued)
            if (state === 1) {
              setStatus('playing');
              applyAudioSettings(event.target);
              startPositionMonitoring();
              if (onPreviewActiveChange) onPreviewActiveChange(true);
            } else if (state === 2) {
              setStatus('paused');
              stopPositionMonitoring();
              if (onPreviewActiveChange) onPreviewActiveChange(false);
            } else if (state === 3) {
              setStatus('buffering');
            } else if (state === 0) {
              setStatus('completed');
              stopPositionMonitoring();
              if (onPreviewActiveChange) onPreviewActiveChange(false);
            }
          },
          onError: (event: any) => {
            const code = event.data;
            logDiagnostic(`onError code: ${code}`);
            stopPositionMonitoring();
            setStatus('unavailable');
            if (onPreviewActiveChange) onPreviewActiveChange(false);

            if (code === 101 || code === 150) {
              setErrorMessage(
                'The video owner has restricted this video from playing in embedded browsers. Live preview is unavailable for this specific video, but you can still cut and download your clip using SAVO below.'
              );
            } else if (code === 100) {
              setErrorMessage('The requested video was not found or has been marked private.');
            } else if (code === 2) {
              setErrorMessage('Invalid video playback parameters.');
            } else {
              setErrorMessage('Live video preview could not be loaded. You can still cut and download your selection.');
            }
          }
        }
      });
    } catch (err: any) {
      stopPositionMonitoring();
      setStatus('unavailable');
      setErrorMessage(err.message || 'Failed to initialize YouTube IFrame Player.');
      logDiagnostic(`Initialization error: ${err.message}`);
    }
  };

  // Direct user-gesture unmute
  const handleEnableAudio = () => {
    userExplicitlyMutedRef.current = false;
    logDiagnostic('Direct user activation: Enable Audio clicked');
    if (playerRef.current) {
      try {
        if (typeof playerRef.current.unMute === 'function') {
          playerRef.current.unMute();
        }
        if (typeof playerRef.current.setVolume === 'function') {
          playerRef.current.setVolume(volumeRef.current || 100);
        }
        if (typeof playerRef.current.playVideo === 'function') {
          playerRef.current.playVideo();
        }
        setIsMuted(false);
        setIsAutoplayMuted(false);
        logDiagnostic('Unmuted successfully via direct button');
      } catch (e: any) {
        logDiagnostic(`Unmute error: ${e.message}`);
      }
    }
  };

  // Toggle Mute / Unmute
  const handleToggleMute = () => {
    if (!playerRef.current) return;
    try {
      if (isMuted) {
        userExplicitlyMutedRef.current = false;
        playerRef.current.unMute();
        playerRef.current.setVolume(volumeRef.current || 100);
        setIsMuted(false);
        setIsAutoplayMuted(false);
        logDiagnostic('Toggled to: unmuted');
      } else {
        userExplicitlyMutedRef.current = true;
        playerRef.current.mute();
        setIsMuted(true);
        setIsAutoplayMuted(false);
        logDiagnostic('Toggled to: muted');
      }
    } catch (e: any) {
      logDiagnostic(`Toggle mute error: ${e.message}`);
    }
  };

  // Volume slider adjustment
  const handleVolumeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newVol = parseInt(e.target.value, 10);
    setVolume(newVol);
    volumeRef.current = newVol;

    if (playerRef.current && typeof playerRef.current.setVolume === 'function') {
      try {
        playerRef.current.setVolume(newVol);
        if (newVol > 0 && isMuted) {
          playerRef.current.unMute();
          setIsMuted(false);
          userExplicitlyMutedRef.current = false;
          setIsAutoplayMuted(false);
        } else if (newVol === 0) {
          playerRef.current.mute();
          setIsMuted(true);
        }
      } catch {
        // Ignore
      }
    }
  };

  // Replay from selected start timestamp with restored audio
  const handleReplay = () => {
    if (!playerRef.current) {
      handleStartPreview();
      return;
    }

    try {
      setStatus('playing');
      applyAudioSettings(playerRef.current);
      playerRef.current.seekTo(activeRangeRef.current.start, true);
      playerRef.current.playVideo();
      startPositionMonitoring();
      logDiagnostic(`Replay started from ${activeRangeRef.current.start}s`);
      if (onPreviewActiveChange) onPreviewActiveChange(true);
    } catch {
      handleStartPreview();
    }
  };

  // Pause preview playback
  const handlePause = () => {
    if (!playerRef.current) return;
    try {
      playerRef.current.pauseVideo();
      setStatus('paused');
      stopPositionMonitoring();
      logDiagnostic('Playback paused');
      if (onPreviewActiveChange) onPreviewActiveChange(false);
    } catch {
      // Ignore
    }
  };

  // Stop preview and reset to start timestamp
  const handleStop = () => {
    if (!playerRef.current) return;
    try {
      playerRef.current.pauseVideo();
      playerRef.current.seekTo(activeRangeRef.current.start, true);
      setCurrentTimeSec(activeRangeRef.current.start);
      setStatus('paused');
      stopPositionMonitoring();
      logDiagnostic('Playback stopped');
      if (onPreviewActiveChange) onPreviewActiveChange(false);
    } catch {
      // Ignore
    }
  };

  return (
    <div className="rounded-2xl glass-panel p-6 border border-gold-500/30 bg-studio-950/80 space-y-5">
      {/* Header & Status Indicator */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-studio-800">
        <div className="flex items-center gap-2.5">
          <div className="w-7 h-7 rounded-lg bg-gold-500/10 border border-gold-500/30 flex items-center justify-center text-gold-400">
            <Tv className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-white tracking-tight flex items-center gap-2">
              Live Clip Preview
              <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-studio-800 text-studio-300 border border-studio-700">
                YouTube IFrame Player
              </span>
            </h3>
            <p className="text-[11px] text-studio-400">
              Watch ONLY your selected range ({startFormatted} – {endFormatted}) with sound before processing.
            </p>
          </div>
        </div>

        {/* Dynamic Status Badge */}
        <div className="flex items-center gap-2 self-start sm:self-auto">
          {status === 'playing' && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold bg-gold-500/15 text-gold-300 border border-gold-500/30 animate-pulse">
              <span className="w-1.5 h-1.5 rounded-full bg-gold-400 animate-ping" />
              Playing Preview
            </span>
          )}
          {status === 'buffering' && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30">
              <Loader2 className="w-3 h-3 animate-spin" />
              Buffering...
            </span>
          )}
          {status === 'loading' && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold bg-blue-500/15 text-blue-300 border border-blue-500/30">
              <Loader2 className="w-3 h-3 animate-spin" />
              Loading Player...
            </span>
          )}
          {status === 'completed' && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
              <Sparkles className="w-3 h-3 text-emerald-400" />
              Preview Completed
            </span>
          )}
          {status === 'paused' && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold bg-studio-800 text-studio-300 border border-studio-700">
              Paused
            </span>
          )}
          {status === 'unavailable' && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold bg-red-950/60 text-red-300 border border-red-800/60">
              Preview Unavailable
            </span>
          )}
          {status === 'idle' && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold bg-studio-800/60 text-studio-400 border border-studio-700">
              Ready
            </span>
          )}
        </div>
      </div>

      {/* Video Player Display Container */}
      <div className="relative w-full max-w-2xl mx-auto aspect-video rounded-xl overflow-hidden bg-studio-950 border border-studio-800 shadow-2xl">
        {/* The YouTube iframe attaches to this DOM node */}
        <div id={containerId.current} className="w-full h-full" />

        {/* Initial Overlay / Placeholder when not yet loaded */}
        {!isPlayerInitialized && status !== 'unavailable' && (
          <div className="absolute inset-0 bg-gradient-to-t from-studio-950 via-studio-900/90 to-studio-950 flex flex-col items-center justify-center p-6 text-center z-10">
            <div className="w-14 h-14 rounded-2xl bg-gold-500/10 border border-gold-500/30 flex items-center justify-center text-gold-400 mb-3 shadow-lg group-hover:scale-105 transition-all">
              <Film className="w-7 h-7" />
            </div>
            <h4 className="text-sm font-bold text-white mb-1">
              Live Preview Ready
            </h4>
            <p className="text-xs text-studio-400 max-w-md leading-relaxed mb-4">
              Click below to stream the selected segment ({startFormatted} to {endFormatted}) with sound directly from YouTube without downloading any video files.
            </p>
            <button
              type="button"
              onClick={handleStartPreview}
              disabled={status === 'loading'}
              className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-gold-500 to-gold-600 hover:from-gold-400 hover:to-gold-500 text-charcoal-950 font-bold text-xs shadow-lg shadow-gold-500/20 flex items-center gap-2 transition-all disabled:opacity-50"
            >
              {status === 'loading' ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Initializing Player...</span>
                </>
              ) : (
                <>
                  <Play className="w-4 h-4 fill-charcoal-950" />
                  <span>Preview Selected Clip with Audio ({durationFormatted})</span>
                </>
              )}
            </button>
          </div>
        )}

        {/* Error / Embedding Restriction Banner */}
        {status === 'unavailable' && (
          <div className="absolute inset-0 bg-studio-950/95 flex flex-col items-center justify-center p-6 text-center z-10 space-y-3">
            <div className="w-12 h-12 rounded-xl bg-red-950/80 border border-red-800/80 flex items-center justify-center text-red-400">
              <AlertCircle className="w-6 h-6" />
            </div>
            <h4 className="text-sm font-bold text-red-200">
              Live Preview Restricted by Uploader
            </h4>
            <p className="text-xs text-studio-300 max-w-md leading-relaxed">
              {errorMessage || 'This YouTube video cannot be embedded. However, full precision clipping and downloading remain fully operational.'}
            </p>
            <div className="text-[11px] text-gold-400/80 bg-studio-900 px-3 py-1.5 rounded-lg border border-studio-800">
              Tip: You can continue to cut your clip ({startFormatted} – {endFormatted}) below.
            </div>
          </div>
        )}
      </div>

      {/* Autoplay Policy Audio Warning & Immediate Unmute Button */}
      {isAutoplayMuted && (
        <div className="p-3 rounded-xl bg-gold-950/40 border border-gold-500/40 text-xs text-gold-200 flex items-center justify-between gap-3 animate-fade-in">
          <div className="flex items-center gap-2">
            <VolumeX className="w-4 h-4 text-gold-400 shrink-0" />
            <span>Audio was muted by browser autoplay policy. Click to enable sound:</span>
          </div>
          <button
            type="button"
            onClick={handleEnableAudio}
            className="px-3 py-1 rounded-lg bg-gold-500 hover:bg-gold-400 text-charcoal-950 font-bold text-[11px] shadow-sm transition-colors flex items-center gap-1.5 cursor-pointer"
          >
            <Volume2 className="w-3.5 h-3.5" />
            <span>Enable Audio</span>
          </button>
        </div>
      )}

      {/* Outdated/Stale Selection Warning */}
      {isRangeStale && (
        <div className="p-3 rounded-xl bg-amber-950/40 border border-amber-800/50 text-xs text-amber-300 flex items-center justify-between gap-3 animate-fade-in">
          <div className="flex items-center gap-2">
            <Info className="w-4 h-4 text-amber-400 shrink-0" />
            <span>
              Timeline selection changed to <strong>{startFormatted} – {endFormatted}</strong>. Update preview to match.
            </span>
          </div>
          <button
            type="button"
            onClick={handleStartPreview}
            className="px-3 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 font-semibold text-[11px] border border-amber-500/40 shrink-0 transition-colors cursor-pointer"
          >
            Update Preview
          </button>
        </div>
      )}

      {/* Control Bar: Time, Volume, and Action Buttons */}
      <div className="flex flex-col lg:flex-row items-center justify-between gap-4 pt-1">
        {/* Playback Position Counter */}
        <div className="flex items-center gap-2 text-xs font-mono text-studio-400">
          <Clock className="w-3.5 h-3.5 text-gold-400" />
          <span>Playback:</span>
          <span className="text-white font-bold">{formatSeconds(currentTimeSec)}</span>
          <span className="text-studio-600">/</span>
          <span className="text-gold-400 font-semibold">{endFormatted}</span>
          <span className="text-[11px] text-studio-500">
            ({durationFormatted} segment)
          </span>
        </div>

        {/* Volume & Audio Controls */}
        <div className="flex items-center gap-2 text-xs text-studio-300">
          <button
            type="button"
            onClick={handleToggleMute}
            className="p-1.5 rounded-lg bg-studio-900 hover:bg-studio-800 text-studio-300 hover:text-gold-400 border border-studio-800 transition-colors cursor-pointer"
            title={isMuted ? 'Unmute Audio' : 'Mute Audio'}
          >
            {isMuted ? (
              <VolumeX className="w-4 h-4 text-red-400" />
            ) : volume > 50 ? (
              <Volume2 className="w-4 h-4 text-gold-400" />
            ) : (
              <Volume1 className="w-4 h-4 text-gold-400" />
            )}
          </button>

          <input
            type="range"
            min={0}
            max={100}
            value={isMuted ? 0 : volume}
            onChange={handleVolumeChange}
            className="w-20 sm:w-24 accent-gold-500 cursor-pointer h-1.5 bg-studio-800 rounded-lg"
            title={`Volume: ${isMuted ? 0 : volume}%`}
          />

          <span className="font-mono text-[11px] text-studio-400 w-8">
            {isMuted ? '0%' : `${volume}%`}
          </span>
        </div>

        {/* Player Action Buttons */}
        <div className="flex items-center gap-2 w-full lg:w-auto justify-end">
          {status === 'playing' ? (
            <button
              type="button"
              onClick={handlePause}
              className="flex-1 lg:flex-initial px-4 py-2 rounded-xl bg-studio-800 hover:bg-studio-700 text-white font-bold text-xs border border-studio-700 flex items-center justify-center gap-1.5 transition-all shadow-sm cursor-pointer"
            >
              <Pause className="w-3.5 h-3.5" />
              <span>Pause</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={handleStartPreview}
              className="flex-1 lg:flex-initial px-4 py-2 rounded-xl bg-gradient-to-r from-gold-500 to-gold-600 hover:from-gold-400 hover:to-gold-500 text-charcoal-950 font-bold text-xs shadow-md shadow-gold-500/20 flex items-center justify-center gap-1.5 transition-all cursor-pointer"
            >
              <Play className="w-3.5 h-3.5 fill-charcoal-950" />
              <span>{isPlayerInitialized ? 'Play Preview' : 'Preview Selected Clip'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleReplay}
            disabled={!isPlayerInitialized}
            className="px-3.5 py-2 rounded-xl bg-studio-900 hover:bg-studio-800 text-studio-300 hover:text-white font-medium text-xs border border-studio-800 flex items-center gap-1.5 transition-all disabled:opacity-40 cursor-pointer"
            title="Replay from selected start timestamp with audio"
          >
            <RotateCcw className="w-3.5 h-3.5 text-gold-400" />
            <span>Replay</span>
          </button>

          <button
            type="button"
            onClick={handleStop}
            disabled={!isPlayerInitialized}
            className="px-3.5 py-2 rounded-xl bg-studio-900 hover:bg-studio-800 text-studio-300 hover:text-white font-medium text-xs border border-studio-800 flex items-center gap-1.5 transition-all disabled:opacity-40 cursor-pointer"
            title="Stop preview and rewind to start"
          >
            <Square className="w-3.5 h-3.5 text-studio-400" />
            <span>Stop</span>
          </button>
        </div>
      </div>

      {/* Diagnostic Activity Panel */}
      {diagnosticLog.length > 0 && (
        <div className="p-2.5 rounded-lg bg-studio-950 border border-studio-800/80 font-mono text-[10px] text-studio-400 space-y-0.5">
          <div className="text-[10px] font-semibold text-gold-400/90 uppercase tracking-wider mb-1 flex items-center justify-between">
            <span>Audio & Playback Diagnostics</span>
            <span className="text-[9px] text-studio-500">IFrame API Monitor</span>
          </div>
          {diagnosticLog.map((log, idx) => (
            <div key={idx} className="truncate">
              {log}
            </div>
          ))}
        </div>
      )}

      {/* Educational Notice */}
      <div className="flex items-start gap-2 text-[11px] text-studio-400 bg-studio-900/40 p-3 rounded-xl border border-studio-800/60">
        <Info className="w-3.5 h-3.5 text-gold-400 shrink-0 mt-0.5" />
        <p className="leading-relaxed">
          <strong>Audio & Video Preview:</strong> Streams audio and video directly through YouTube IFrame API at 100% volume. Use the volume slider or mute button to adjust. If your browser blocks sound autoplay, click <em>Enable Audio</em> above.
        </p>
      </div>
    </div>
  );
};
