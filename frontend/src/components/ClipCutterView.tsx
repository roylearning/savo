import React, { useState, useEffect } from 'react';
import {
  Scissors,
  Clock,
  Sparkles,
  Zap,
  Film,
  Download,
  AlertCircle,
  CheckCircle2,
  Loader2,
  Search,
  Clipboard,
  X,
  Sliders,
  ShieldCheck,
  Monitor,
  ArrowRight,
  History,
  Music,
  Radio
} from 'lucide-react';
import { VideoMetadata, CutMode, ExportMode, ClipMediaType, AudioFormat, ClipEstimateResponse, DownloadItem } from '../types';
import { api } from '../api';
import { YouTubePreviewPlayer } from './YouTubePreviewPlayer';
import { DualRangeSlider } from './DualRangeSlider';

function extractYouTubeVideoId(url: string, fallbackId?: string): string {
  if (fallbackId && /^[a-zA-Z0-9_-]{11}$/.test(fallbackId.trim())) {
    return fallbackId.trim();
  }
  const clean = (url || '').trim();
  const m = clean.match(
    /(?:youtube\.com\/(?:live\/|shorts\/|v\/|e(?:mbed)?\/|[^\/\n\s]+\/\S+\/|.*[?&]v=)|youtu\.be\/)([a-zA-Z0-9_-]{11})/i
  );
  if (m && m[1]) return m[1];
  return fallbackId || '';
}

interface SessionClipRecord {
  id: string;
  title: string;
  range: string;
  modeLabel: string;
}

interface ClipCutterViewProps {
  isActive?: boolean;
  queue?: DownloadItem[];
  history?: DownloadItem[];
  onClipCreated: () => void;
  onNavigateToQueue?: () => void;
  onNavigateToHistory?: () => void;
  onRequireAuth?: () => void;
}

export const ClipCutterView: React.FC<ClipCutterViewProps> = ({
  isActive = true,
  queue = [],
  history = [],
  onClipCreated,
  onNavigateToQueue,
  onNavigateToHistory,
  onRequireAuth
}) => {
  const [url, setUrl] = useState('');
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [metadata, setMetadata] = useState<VideoMetadata | null>(null);

  // Timestamp State
  const [startHours, setStartHours] = useState(0);
  const [startMinutes, setStartMinutes] = useState(0);
  const [startSeconds, setStartSeconds] = useState(0);

  const [endHours, setEndHours] = useState(0);
  const [endMinutes, setEndMinutes] = useState(0);
  const [endSeconds, setEndSeconds] = useState(30);

  // Settings
  const [mediaType, setMediaType] = useState<ClipMediaType>('video');
  const [exportMode, setExportMode] = useState<ExportMode>('original');
  const [cutMode, setCutMode] = useState<CutMode>('frame_accurate');
  const [outputFormat, setOutputFormat] = useState<'mp4' | 'webm'>('mp4');
  const [audioFormat, setAudioFormat] = useState<AudioFormat>('mp3');
  const [selectedQuality, setSelectedQuality] = useState<string>('best');

  // Preview & Video Player State
  const [previewError, setPreviewError] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentPlayTime, setCurrentPlayTime] = useState(0);

  // Cutting Action State (persists video + URL across multiple clip exports)
  const [cutting, setCutting] = useState(false);
  const [lastSubmittedClip, setLastSubmittedClip] = useState<SessionClipRecord | null>(null);
  const [sessionClips, setSessionClips] = useState<SessionClipRecord[]>([]);
  const [validationResult, setValidationResult] = useState<ClipEstimateResponse | null>(null);

  const totalSourceDuration = typeof metadata?.duration === 'number' && metadata.duration > 0 ? metadata.duration : 0;
  const isLiveStream = Boolean(metadata?.is_live);

  // Compute canonical timestamp strings
  const getTimestampString = (h: number, m: number, s: number) => {
    const pad = (n: number) => n.toString().padStart(2, '0');
    return `${pad(Math.max(0, h))}:${pad(Math.max(0, m))}:${pad(Math.max(0, s))}`;
  };

  const getStartTimeSec = () => startHours * 3600 + startMinutes * 60 + startSeconds;
  const getEndTimeSec = () => endHours * 3600 + endMinutes * 60 + endSeconds;

  const currentDurationSec = Math.max(0, getEndTimeSec() - getStartTimeSec());

  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) setUrl(text.trim());
    } catch {
      // Clipboard permissions unavailable
    }
  };

  const handleClear = () => {
    setUrl('');
    setError(null);
    setMetadata(null);
    setValidationResult(null);
    setLastSubmittedClip(null);
    setSessionClips([]);
  };

  const handleAnalyze = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const targetUrl = url.trim();
    if (!targetUrl) {
      setError('Please provide a valid video URL.');
      return;
    }

    setAnalyzing(true);
    setError(null);
    setMetadata(null);
    setValidationResult(null);
    setLastSubmittedClip(null);
    setSessionClips([]);

    try {
      const data = await api.analyzeUrl(targetUrl);
      setMetadata(data);

      // Default start: 00:00:00, default end: min(video duration, 30s)
      const dur = typeof data.duration === 'number' && data.duration > 0 ? data.duration : 30;
      setStartHours(0);
      setStartMinutes(0);
      setStartSeconds(0);

      const endSec = Math.min(dur, 30);
      setEndHours(Math.floor(endSec / 3600));
      setEndMinutes(Math.floor((endSec % 3600) / 60));
      setEndSeconds(Math.floor(endSec % 60));
    } catch (err: any) {
      setError(err.message || 'Failed to inspect media stream from this URL.');
    } finally {
      setAnalyzing(false);
    }
  };

  // Re-validate whenever timestamps or mode change
  useEffect(() => {
    if (!metadata) return;

    const startSec = getStartTimeSec();
    const endSec = getEndTimeSec();

    let err: string | null = null;
    if (endSec <= startSec) {
      err = 'End timestamp must be strictly after start timestamp.';
    } else if (!isLiveStream && totalSourceDuration > 0 && endSec > totalSourceDuration) {
      err = `End timestamp exceeds source video duration (${metadata.duration_string || `${totalSourceDuration}s`}).`;
    } else if (endSec - startSec < 1) {
      err = 'Clip length must be at least 1 second.';
    } else if (endSec - startSec > 14400) {
      err = 'Single clip length exceeds maximum allowed clip duration (4 hours). Split into shorter clips.';
    }

    const effectiveOutFmt =
      mediaType === 'audio' ? audioFormat : exportMode === 'universal' ? 'mp4' : outputFormat;

    setValidationResult({
      start_seconds: startSec,
      end_seconds: endSec,
      duration_seconds: Math.max(0, endSec - startSec),
      duration_formatted: getTimestampString(
        Math.floor(Math.max(0, endSec - startSec) / 3600),
        Math.floor((Math.max(0, endSec - startSec) % 3600) / 60),
        Math.floor(Math.max(0, endSec - startSec) % 60)
      ),
      media_type: mediaType,
      cut_mode: cutMode,
      export_mode: exportMode,
      output_format: effectiveOutFmt,
      is_valid: err === null,
      validation_error: err
    });
  }, [startHours, startMinutes, startSeconds, endHours, endMinutes, endSeconds, mediaType, audioFormat, cutMode, exportMode, outputFormat, metadata, isLiveStream, totalSourceDuration]);

  // Handle Range Slider Adjustments
  const handleRangeStartChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const s = Math.max(0, parseInt(e.target.value, 10));
    setStartHours(Math.floor(s / 3600));
    setStartMinutes(Math.floor((s % 3600) / 60));
    setStartSeconds(Math.floor(s % 60));
  };

  const handleRangeEndChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const s = Math.max(0, parseInt(e.target.value, 10));
    setEndHours(Math.floor(s / 3600));
    setEndMinutes(Math.floor((s % 3600) / 60));
    setEndSeconds(Math.floor(s % 60));
  };

  const handleCreateClip = async () => {
    if (!metadata || !validationResult || !validationResult.is_valid) return;

    // Capture exact immutable parameter snapshot for this export request
    const snapshotUrl = url.trim();
    const snapshotMeta = metadata;
    const snapshotDuration = validationResult.duration_seconds;
    const snapshotStart = getTimestampString(startHours, startMinutes, startSeconds);
    const snapshotEnd = getTimestampString(endHours, endMinutes, endSeconds);
    const snapshotMediaType = mediaType;
    const snapshotCutMode = cutMode;
    const snapshotExportMode = exportMode;
    const snapshotAudioFmt = audioFormat;
    const snapshotFormat =
      snapshotMediaType === 'audio'
        ? snapshotAudioFmt
        : snapshotExportMode === 'universal'
          ? 'mp4'
          : outputFormat;
    const snapshotQuality = snapshotMediaType === 'audio' ? 'audio' : selectedQuality;

    setCutting(true);
    setError(null);

    try {
      const createdItem = await api.createClip({
        url: snapshotUrl,
        title: snapshotMeta.title,
        uploader: snapshotMeta.uploader || snapshotMeta.channel || '',
        duration: snapshotDuration,
        thumbnail: snapshotMeta.thumbnail || '',
        start_time: snapshotStart,
        end_time: snapshotEnd,
        media_type: snapshotMediaType,
        cut_mode: snapshotCutMode,
        export_mode: snapshotExportMode,
        output_format: snapshotFormat,
        audio_format: snapshotAudioFmt,
        selected_quality: snapshotQuality
      });

      const clipRec: SessionClipRecord = {
        id: createdItem.id,
        title: createdItem.title || snapshotMeta.title,
        range: `${snapshotStart} – ${snapshotEnd}`,
        modeLabel:
          snapshotMediaType === 'audio'
            ? `Audio Only (${snapshotAudioFmt.toUpperCase()})`
            : snapshotExportMode === 'universal'
              ? 'Universal MP4'
              : 'Original Quality'
      };
      setLastSubmittedClip(clipRec);
      setSessionClips((prev) => [clipRec, ...prev]);

      // Refresh queue/history without navigating away from Clip Cutter
      onClipCreated();
    } catch (err: any) {
      if (err.message && err.message.toLowerCase().includes('authentication') && onRequireAuth) {
        onRequireAuth();
      }
      setError(err.message || 'Failed to dispatch clip cutting task.');
    } finally {
      setCutting(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      {/* Brand & Introduction Header */}
      <div className="p-6 rounded-2xl glass-panel border border-gold-500/20 bg-gradient-to-r from-studio-950 via-studio-900 to-studio-950 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-gold-400 to-gold-600 flex items-center justify-center text-charcoal-950 shadow-md">
              <Scissors className="w-4 h-4 font-bold" />
            </div>
            <h2 className="text-lg font-bold text-white tracking-tight">
              Clip Cutter
            </h2>
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-gold-500/20 text-gold-300 border border-gold-500/40">
              MULTI-CLIP STUDIO
            </span>
          </div>
          <p className="text-xs text-studio-400 mt-1 max-w-2xl leading-relaxed">
            Extract multiple high-precision segments from a single video without re-entering the URL or downloading full files. Preserves authentic source resolution (up to 4K/8K).
          </p>
        </div>
      </div>

      {/* URL Input Form */}
      <form onSubmit={handleAnalyze} className="rounded-2xl glass-panel p-4 md:p-6 border border-studio-800 space-y-4">
        <label className="block text-xs font-semibold text-studio-300">
          YouTube Video Link
        </label>
        <div className="relative flex items-center">
          <input
            type="text"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="Paste YouTube video URL (e.g. https://www.youtube.com/watch?v=...)"
            disabled={analyzing}
            className="w-full pl-4 pr-32 py-3 bg-studio-900 border border-studio-700/80 rounded-xl text-sm font-medium text-white placeholder-studio-500 focus:outline-none focus:ring-1 focus:ring-gold-400 transition-all shadow-inner"
          />

          <div className="absolute right-2 flex items-center gap-1.5">
            {url && (
              <button
                type="button"
                onClick={handleClear}
                className="p-1.5 rounded-lg text-studio-400 hover:text-white hover:bg-studio-800 transition-colors"
                title="Clear input"
              >
                <X className="w-4 h-4" />
              </button>
            )}

            {!url && (
              <button
                type="button"
                onClick={handlePaste}
                className="hidden sm:flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-studio-300 hover:text-white bg-studio-800 hover:bg-studio-750 transition-colors"
                title="Paste from clipboard"
              >
                <Clipboard className="w-3.5 h-3.5" />
                <span>Paste</span>
              </button>
            )}

            <button
              type="submit"
              disabled={analyzing || !url.trim()}
              className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-gradient-to-r from-gold-500 to-gold-600 hover:from-gold-400 hover:to-gold-500 text-charcoal-950 font-bold text-xs shadow-md transition-all disabled:opacity-50"
            >
              {analyzing ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Inspecting...</span>
                </>
              ) : (
                <>
                  <Search className="w-3.5 h-3.5" />
                  <span>Analyze</span>
                </>
              )}
            </button>
          </div>
        </div>

        {error && (
          <div className="p-3.5 rounded-xl bg-red-950/40 border border-red-800/60 text-xs text-red-300 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}
      </form>

      {/* Video Inspector & Clip Range Editor */}
      {metadata && (
        <div className="space-y-6 animate-fade-in">
          {/* Metadata Overview Card */}
          <div className="rounded-2xl glass-panel p-6 border border-studio-800 bg-studio-900/60">
            <div className="flex flex-col md:flex-row gap-5 items-start">
              {metadata.thumbnail && (
                <div className="w-full md:w-56 aspect-video rounded-xl overflow-hidden bg-studio-950 border border-studio-800 shrink-0 relative group">
                  <img
                    src={metadata.thumbnail}
                    alt={metadata.title}
                    className="w-full h-full object-cover"
                  />
                  {metadata.duration_string && (
                    <span className="absolute bottom-2 right-2 px-2 py-0.5 rounded bg-black/80 font-mono text-[10px] text-white font-semibold">
                      {metadata.duration_string}
                    </span>
                  )}
                </div>
              )}

              <div className="flex-1 space-y-2">
                <h3 className="text-base font-bold text-white leading-snug line-clamp-2">
                  {metadata.title}
                </h3>
                <div className="flex flex-wrap items-center gap-3 text-xs text-studio-400">
                  {metadata.uploader && (
                    <span className="text-gold-300 font-medium">{metadata.uploader}</span>
                  )}
                  {metadata.duration_string && (
                    <span className="inline-flex items-center gap-1">
                      • Duration: {metadata.duration_string}
                      {isLiveStream && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-red-500/20 text-red-300 border border-red-500/40 text-[10px] font-bold">
                          <Radio className="w-2.5 h-2.5 animate-pulse" />
                          LIVE STREAM
                        </span>
                      )}
                    </span>
                  )}
                  <span>• {metadata.available_resolutions.length} source streams available</span>
                </div>

                {/* Available Source Resolutions Pills */}
                <div className="pt-2">
                  <span className="text-[11px] font-semibold text-studio-400 block mb-1.5">
                    Available Source Resolutions:
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {metadata.available_resolutions.slice(0, 7).map((res) => (
                      <span
                        key={res.value}
                        className="px-2 py-0.5 rounded text-[11px] font-mono bg-studio-800 text-studio-300 border border-studio-700"
                      >
                        {res.label}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Precision Timestamp Editor */}
          <div className="rounded-2xl glass-panel p-6 border border-gold-500/30 space-y-6">
            <div className="flex items-center justify-between pb-3 border-b border-studio-800">
              <div className="flex items-center gap-2">
                <Clock className="w-4 h-4 text-gold-400" />
                <h3 className="text-sm font-bold text-white">Precision Timestamp Editor</h3>
              </div>
              <div className="text-xs font-mono text-gold-400 font-semibold bg-studio-900 px-3 py-1 rounded-xl border border-gold-500/30 flex items-center gap-2 shadow-sm">
                <span className="text-[10px] text-studio-400 uppercase tracking-wider font-sans font-bold">Clip Duration:</span>
                <span>{validationResult?.duration_formatted || '00:00:30'}</span>
              </div>
            </div>

            {/* Side-by-Side Start and End Time Values on the Same Row */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-6">
              {/* Start Time Column */}
              <div className="p-4 sm:p-5 rounded-2xl bg-studio-900/90 border border-emerald-500/30 shadow-md space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse shadow-sm shadow-emerald-400/50" />
                    <span className="text-xs font-bold uppercase tracking-wider text-emerald-300">Start Time</span>
                  </div>
                  <span className="text-xs font-mono font-bold text-emerald-400 bg-emerald-950/60 px-2.5 py-0.5 rounded-lg border border-emerald-800/60">
                    {getTimestampString(startHours, startMinutes, startSeconds)} ({getStartTimeSec()}s)
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-2 pt-1">
                  <div>
                    <span className="text-[10px] text-studio-400 uppercase font-semibold block mb-1">Hours</span>
                    <input
                      type="number"
                      min={0}
                      value={startHours}
                      onChange={(e) => setStartHours(Math.max(0, parseInt(e.target.value || '0', 10)))}
                      className="w-full px-2.5 py-2 bg-studio-950 border border-studio-700 focus:border-emerald-500 rounded-xl text-center font-mono text-sm text-white focus:outline-none focus:ring-1 focus:ring-emerald-400"
                    />
                  </div>
                  <div>
                    <span className="text-[10px] text-studio-400 uppercase font-semibold block mb-1">Minutes</span>
                    <input
                      type="number"
                      min={0}
                      max={59}
                      value={startMinutes}
                      onChange={(e) => setStartMinutes(Math.max(0, Math.min(59, parseInt(e.target.value || '0', 10))))}
                      className="w-full px-2.5 py-2 bg-studio-950 border border-studio-700 focus:border-emerald-500 rounded-xl text-center font-mono text-sm text-white focus:outline-none focus:ring-1 focus:ring-emerald-400"
                    />
                  </div>
                  <div>
                    <span className="text-[10px] text-studio-400 uppercase font-semibold block mb-1">Seconds</span>
                    <input
                      type="number"
                      min={0}
                      max={59}
                      value={startSeconds}
                      onChange={(e) => setStartSeconds(Math.max(0, Math.min(59, parseInt(e.target.value || '0', 10))))}
                      className="w-full px-2.5 py-2 bg-studio-950 border border-studio-700 focus:border-emerald-500 rounded-xl text-center font-mono text-sm text-white focus:outline-none focus:ring-1 focus:ring-emerald-400"
                    />
                  </div>
                </div>
              </div>

              {/* End Time Column */}
              <div className="p-4 sm:p-5 rounded-2xl bg-studio-900/90 border border-gold-500/30 shadow-md space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-full bg-gold-400 shadow-sm shadow-gold-400/50" />
                    <span className="text-xs font-bold uppercase tracking-wider text-gold-300">End Time</span>
                  </div>
                  <span className="text-xs font-mono font-bold text-gold-400 bg-gold-950/60 px-2.5 py-0.5 rounded-lg border border-gold-800/60">
                    {getTimestampString(endHours, endMinutes, endSeconds)} ({getEndTimeSec()}s)
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-2 pt-1">
                  <div>
                    <span className="text-[10px] text-studio-400 uppercase font-semibold block mb-1">Hours</span>
                    <input
                      type="number"
                      min={0}
                      value={endHours}
                      onChange={(e) => setEndHours(Math.max(0, parseInt(e.target.value || '0', 10)))}
                      className="w-full px-2.5 py-2 bg-studio-950 border border-studio-700 focus:border-gold-500 rounded-xl text-center font-mono text-sm text-white focus:outline-none focus:ring-1 focus:ring-gold-400"
                    />
                  </div>
                  <div>
                    <span className="text-[10px] text-studio-400 uppercase font-semibold block mb-1">Minutes</span>
                    <input
                      type="number"
                      min={0}
                      max={59}
                      value={endMinutes}
                      onChange={(e) => setEndMinutes(Math.max(0, Math.min(59, parseInt(e.target.value || '0', 10))))}
                      className="w-full px-2.5 py-2 bg-studio-950 border border-studio-700 focus:border-gold-500 rounded-xl text-center font-mono text-sm text-white focus:outline-none focus:ring-1 focus:ring-gold-400"
                    />
                  </div>
                  <div>
                    <span className="text-[10px] text-studio-400 uppercase font-semibold block mb-1">Seconds</span>
                    <input
                      type="number"
                      min={0}
                      max={59}
                      value={endSeconds}
                      onChange={(e) => setEndSeconds(Math.max(0, Math.min(59, parseInt(e.target.value || '0', 10))))}
                      className="w-full px-2.5 py-2 bg-studio-950 border border-studio-700 focus:border-gold-500 rounded-xl text-center font-mono text-sm text-white focus:outline-none focus:ring-1 focus:ring-gold-400"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Interactive Timeline Dual-Thumb Slider or Live Stream Dynamic Notice */}
            {totalSourceDuration > 0 ? (
              <div className="space-y-4 pt-2 p-4 sm:p-5 rounded-2xl bg-studio-900/60 border border-studio-800">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-white flex items-center gap-1.5">
                    <Sliders className="w-3.5 h-3.5 text-gold-400" />
                    Interactive Timeline Range Slider
                  </span>
                  <div className="flex items-center gap-2 font-mono text-xs">
                    <span className="text-emerald-400 font-semibold">{getTimestampString(startHours, startMinutes, startSeconds)}</span>
                    <span className="text-studio-500">to</span>
                    <span className="text-gold-400 font-semibold">{getTimestampString(endHours, endMinutes, endSeconds)}</span>
                    <span className="text-studio-500">of</span>
                    <span className="text-studio-300">{metadata?.duration_string || `${totalSourceDuration}s`}</span>
                  </div>
                </div>

                {/* Unified Dual-Thumb Range Slider */}
                <DualRangeSlider
                  min={0}
                  max={totalSourceDuration}
                  startValue={getStartTimeSec()}
                  endValue={getEndTimeSec()}
                  onChangeStart={(newStartSec) => {
                    setStartHours(Math.floor(newStartSec / 3600));
                    setStartMinutes(Math.floor((newStartSec % 3600) / 60));
                    setStartSeconds(Math.floor(newStartSec % 60));
                  }}
                  onChangeEnd={(newEndSec) => {
                    setEndHours(Math.floor(newEndSec / 3600));
                    setEndMinutes(Math.floor((newEndSec % 3600) / 60));
                    setEndSeconds(Math.floor(newEndSec % 60));
                  }}
                  formatTimestamp={(sec) =>
                    getTimestampString(
                      Math.floor(sec / 3600),
                      Math.floor((sec % 3600) / 60),
                      Math.floor(sec % 60)
                    )
                  }
                />

                {/* Visual Scale Marker and Legend */}
                <div className="flex items-center justify-between text-[10px] font-mono text-studio-500 pt-1 border-t border-studio-800/60">
                  <div className="flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-emerald-400 inline-block shadow-sm shadow-emerald-400/50" />
                    <span className="text-emerald-400 font-semibold">Start: {getTimestampString(startHours, startMinutes, startSeconds)}</span>
                  </div>
                  <span className="text-gold-300 font-bold bg-studio-950/80 px-2 py-0.5 rounded border border-gold-500/20">
                    Selected Duration: {validationResult?.duration_seconds || (getEndTimeSec() - getStartTimeSec())}s
                  </span>
                  <div className="flex items-center gap-1.5">
                    <span className="text-gold-400 font-semibold">End: {getTimestampString(endHours, endMinutes, endSeconds)}</span>
                    <span className="w-2 h-2 rounded-full bg-gold-400 inline-block shadow-sm shadow-gold-400/50" />
                  </div>
                </div>
              </div>
            ) : (
              <div className="p-3.5 rounded-xl bg-amber-950/30 border border-amber-800/50 text-xs text-amber-200 flex items-center gap-2">
                <Radio className="w-4 h-4 text-red-400 shrink-0 animate-pulse" />
                <span>
                  Live stream / dynamic duration detected. Enter your Start and End timestamps above to extract only the desired time section without downloading the full broadcast.
                </span>
              </div>
            )}

            {/* Validation Feedback Banner */}
            {validationResult && !validationResult.is_valid && (
              <div className="p-3 rounded-xl bg-red-950/40 border border-red-800/60 text-xs text-red-300 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
                <span>{validationResult.validation_error}</span>
              </div>
            )}
          </div>

          {/* Live Clip Preview Player */}
          {metadata && (
            <YouTubePreviewPlayer
              videoId={extractYouTubeVideoId(url, metadata.id)}
              startSeconds={getStartTimeSec()}
              endSeconds={getEndTimeSec()}
              durationFormatted={validationResult?.duration_formatted || getTimestampString(0, 0, currentDurationSec)}
              startFormatted={getTimestampString(startHours, startMinutes, startSeconds)}
              endFormatted={getTimestampString(endHours, endMinutes, endSeconds)}
              hasAudio={metadata.available_resolutions?.some(r => r.has_audio) ?? true}
              isActive={isActive}
            />
          )}

          {/* Processing Engine & Quality Settings */}
          <div className="rounded-2xl glass-panel p-6 border border-studio-800 space-y-6">
            <div className="flex items-center gap-2 pb-3 border-b border-studio-800">
              <Sliders className="w-4 h-4 text-gold-400" />
              <h3 className="text-sm font-bold text-white">Engine Processing & Output Settings</h3>
            </div>

            {/* Export Selection: Video Clip vs Audio Only */}
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-studio-300">
                Export Type
              </label>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <button
                  type="button"
                  onClick={() => setMediaType('video')}
                  className={`text-left p-4 rounded-xl border cursor-pointer transition-all ${
                    mediaType === 'video'
                      ? 'bg-studio-850 border-gold-500/50 shadow-md shadow-gold-500/10 ring-1 ring-gold-400/30'
                      : 'bg-studio-900/60 border-studio-800 hover:border-studio-700'
                  }`}
                >
                  <div className="flex items-center justify-between mb-1.5">
                    <div className="flex items-center gap-2">
                      <Film className={`w-4 h-4 ${mediaType === 'video' ? 'text-gold-400' : 'text-studio-400'}`} />
                      <span className="text-xs font-bold text-white">Video Clip</span>
                    </div>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-gold-950/80 text-gold-300 border border-gold-800/60">
                      VIDEO + AUDIO
                    </span>
                  </div>
                  <p className="text-[11px] text-studio-400 leading-relaxed">
                    Export video clip in MP4 or WebM with Original Quality preservation or Universal WMP compatibility.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setMediaType('audio')}
                  className={`text-left p-4 rounded-xl border cursor-pointer transition-all ${
                    mediaType === 'audio'
                      ? 'bg-studio-850 border-emerald-500/50 shadow-md shadow-emerald-500/10 ring-1 ring-emerald-400/30'
                      : 'bg-studio-900/60 border-studio-800 hover:border-studio-700'
                  }`}
                >
                  <div className="flex items-center justify-between mb-1.5">
                    <div className="flex items-center gap-2">
                      <Music className={`w-4 h-4 ${mediaType === 'audio' ? 'text-emerald-400' : 'text-studio-400'}`} />
                      <span className="text-xs font-bold text-white">Audio Only</span>
                    </div>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-950/80 text-emerald-300 border border-emerald-800/60">
                      MP3 / M4A / WAV
                    </span>
                  </div>
                  <p className="text-[11px] text-studio-400 leading-relaxed">
                    Extract strictly the audio stream for the selected range without downloading video frames. Appears under Audio Downloads.
                  </p>
                </button>
              </div>
            </div>

            {mediaType === 'audio' ? (
              <div className="space-y-4 p-4 rounded-xl bg-studio-900/50 border border-emerald-500/20">
                <label className="block text-xs font-semibold text-studio-300">
                  Audio Output Format
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {[
                    { id: 'mp3' as AudioFormat, name: 'MP3', desc: 'Universal 320kbps VBR high-fidelity audio' },
                    { id: 'm4a' as AudioFormat, name: 'M4A / AAC', desc: 'Stream-preserved AAC when native, 192k fallback' },
                    { id: 'wav' as AudioFormat, name: 'WAV', desc: 'Uncompressed lossless PCM 16-bit audio' }
                  ].map((fmt) => (
                    <button
                      key={fmt.id}
                      type="button"
                      onClick={() => setAudioFormat(fmt.id)}
                      className={`text-left p-3.5 rounded-xl border cursor-pointer transition-all ${
                        audioFormat === fmt.id
                          ? 'bg-studio-850 border-emerald-500/60 ring-1 ring-emerald-400/30 shadow-sm'
                          : 'bg-studio-950/60 border-studio-800 hover:border-studio-700'
                      }`}
                    >
                      <div className="text-xs font-bold text-white mb-1">{fmt.name}</div>
                      <div className="text-[11px] text-studio-400 leading-snug">{fmt.desc}</div>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <>
            {/* Export Mode Selection: Original Quality vs Universal Compatibility */}
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-studio-300">
                Export Mode
              </label>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div
                  onClick={() => setExportMode('original')}
                  className={`p-4 rounded-xl border cursor-pointer transition-all ${
                    exportMode === 'original'
                      ? 'bg-studio-850 border-gold-500/50 shadow-md shadow-gold-500/10 ring-1 ring-gold-400/30'
                      : 'bg-studio-900/60 border-studio-800 hover:border-studio-700'
                  }`}
                >
                  <div className="flex items-center justify-between mb-2">
                    <div className="flex items-center gap-2">
                      <Sparkles className={`w-4 h-4 ${exportMode === 'original' ? 'text-gold-400' : 'text-studio-400'}`} />
                      <span className="text-xs font-bold text-white">Original Quality</span>
                    </div>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-gold-950/80 text-gold-300 border border-gold-800/60">
                      STREAM PRESERVATION
                    </span>
                  </div>
                  <p className="text-[11px] text-studio-400 leading-relaxed">
                    Preserve source quality and codec wherever possible. Best for VLC and compatible players. Retains authentic bitrates, high FPS, and resolutions up to 4K without forced conversion.
                  </p>
                </div>

                <div
                  onClick={() => {
                    setExportMode('universal');
                    setOutputFormat('mp4');
                  }}
                  className={`p-4 rounded-xl border cursor-pointer transition-all ${
                    exportMode === 'universal'
                      ? 'bg-studio-850 border-gold-500/50 shadow-md shadow-gold-500/10 ring-1 ring-gold-400/30'
                      : 'bg-studio-900/60 border-studio-800 hover:border-studio-700'
                  }`}
                >
                  <div className="flex items-center justify-between mb-2">
                    <div className="flex items-center gap-2">
                      <Monitor className={`w-4 h-4 ${exportMode === 'universal' ? 'text-gold-400' : 'text-studio-400'}`} />
                      <span className="text-xs font-bold text-white">Universal Compatibility</span>
                    </div>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-blue-950/80 text-blue-300 border border-blue-800/60">
                      MAXIMUM COMPATIBILITY
                    </span>
                  </div>
                  <p className="text-[11px] text-studio-400 leading-relaxed">
                    Convert to MP4 (H.264 + AAC) for better compatibility with Windows Media Player and common devices. Transcodes to standard 8-bit SDR yuv420p with faststart.
                  </p>
                </div>
              </div>

              {exportMode === 'universal' && (
                <div className="p-3 rounded-xl bg-blue-950/30 border border-blue-800/40 text-[11px] text-blue-200 flex items-start gap-2.5 mt-2">
                  <AlertCircle className="w-4 h-4 text-blue-400 shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <span className="font-semibold text-blue-300">Notice on Universal Compatibility Re-encoding:</span>
                    <p className="text-studio-300 leading-relaxed">
                      Universal mode converts video to standard H.264 (CRF 19, medium preset) + AAC in yuv420p with faststart to ensure direct playback in Windows Media Player and legacy systems. If the source video contains HDR or Dolby Vision, it will be accurately tone-mapped to SDR BT.709 so colors remain vibrant and natural rather than washed out. Output container is locked to MP4.
                    </p>
                  </div>
                </div>
              )}
            </div>

            {/* Mode 1 vs Mode 2 Selection */}
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-studio-300">
                Cutting Precision Method
              </label>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div
                  onClick={() => setCutMode('frame_accurate')}
                  className={`p-4 rounded-xl border cursor-pointer transition-all ${
                    cutMode === 'frame_accurate'
                      ? 'bg-studio-850 border-gold-500/50 shadow-md shadow-gold-500/10 ring-1 ring-gold-400/30'
                      : 'bg-studio-900/60 border-studio-800 hover:border-studio-700'
                  }`}
                >
                  <div className="flex items-center justify-between mb-2">
                    <div className="flex items-center gap-2">
                      <Film className={`w-4 h-4 ${cutMode === 'frame_accurate' ? 'text-gold-400' : 'text-studio-400'}`} />
                      <span className="text-xs font-bold text-white">Mode 2: Frame-Accurate Cutting</span>
                    </div>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-950/80 text-emerald-300 border border-emerald-800/60">
                      RECOMMENDED
                    </span>
                  </div>
                  <p className="text-[11px] text-studio-400 leading-relaxed">
                    Forces keyframes at exact cut points using FFmpeg smart boundaries. Guarantees the clip starts and ends on the exact second specified.
                  </p>
                </div>

                <div
                  onClick={() => setCutMode('stream_copy')}
                  className={`p-4 rounded-xl border cursor-pointer transition-all ${
                    cutMode === 'stream_copy'
                      ? 'bg-studio-850 border-gold-500/50 shadow-md shadow-gold-500/10 ring-1 ring-gold-400/30'
                      : 'bg-studio-900/60 border-studio-800 hover:border-studio-700'
                  }`}
                >
                  <div className="flex items-center justify-between mb-2">
                    <div className="flex items-center gap-2">
                      <Zap className={`w-4 h-4 ${cutMode === 'stream_copy' ? 'text-gold-400' : 'text-studio-400'}`} />
                      <span className="text-xs font-bold text-white">Mode 1: Pure Stream Copy</span>
                    </div>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-blue-950/80 text-blue-300 border border-blue-800/60">
                      FASTEST (0 RE-ENCODE)
                    </span>
                  </div>
                  <p className="text-[11px] text-studio-400 leading-relaxed">
                    Extracts source video/audio packets without re-encoding. Maximum speed and 100% bit-for-bit source fidelity. Cut points align to nearest source keyframes.
                  </p>
                </div>
              </div>
            </div>

            {/* Quality & Container Format Selectors */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
              <div>
                <label className="block text-xs font-semibold text-studio-300 mb-1.5">
                  Target Resolution
                </label>
                <select
                  value={selectedQuality}
                  onChange={(e) => setSelectedQuality(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-studio-900 border border-studio-700/80 rounded-xl text-xs text-white focus:outline-none focus:ring-1 focus:ring-gold-400"
                >
                  <option value="best">Best Available (Source Maximum)</option>
                  <option value="2160">4K (2160p)</option>
                  <option value="1440">2K (1440p)</option>
                  <option value="1080">1080p Full HD</option>
                  <option value="720">720p HD</option>
                  <option value="480">480p SD</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-studio-300 mb-1.5">
                  Output Container Format
                </label>
                <select
                  value={exportMode === 'universal' ? 'mp4' : outputFormat}
                  onChange={(e) => setOutputFormat(e.target.value as 'mp4' | 'webm')}
                  disabled={exportMode === 'universal'}
                  className="w-full px-3.5 py-2.5 bg-studio-900 border border-studio-700/80 rounded-xl text-xs text-white focus:outline-none focus:ring-1 focus:ring-gold-400 disabled:opacity-60"
                >
                  <option value="mp4">
                    {exportMode === 'universal' ? 'MP4 (Locked for Universal Compatibility)' : 'MP4 (Standard Container)'}
                  </option>
                  {exportMode !== 'universal' && (
                    <option value="webm">WebM (VP9 / Opus Web Optimized)</option>
                  )}
                </select>
              </div>
            </div>
              </>
            )}

            {/* Dispatch Button */}
            <div className="flex items-center justify-between pt-4 border-t border-studio-800">
              <div className="text-xs text-studio-400 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-emerald-400" />
                <span>Saved into account storage with anti-enumeration protection</span>
              </div>

              <button
                type="button"
                onClick={handleCreateClip}
                disabled={cutting || !validationResult?.is_valid}
                className="px-6 py-2.5 rounded-xl bg-gradient-to-r from-gold-500 to-gold-600 hover:from-gold-400 hover:to-gold-500 text-charcoal-950 font-bold text-xs shadow-lg shadow-gold-500/20 flex items-center gap-2 transition-all disabled:opacity-50 cursor-pointer"
              >
                {cutting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>{mediaType === 'audio' ? 'Queueing Audio Clip...' : 'Queueing Clip...'}</span>
                  </>
                ) : (
                  <>
                    {mediaType === 'audio' ? <Music className="w-4 h-4 font-bold" /> : <Scissors className="w-4 h-4 font-bold" />}
                    <span>
                      {sessionClips.length > 0
                        ? `Export Another ${mediaType === 'audio' ? 'Audio ' : ''}Clip (#${sessionClips.length + 1})`
                        : mediaType === 'audio'
                          ? `Extract ${audioFormat.toUpperCase()} Audio Clip`
                          : 'Create Video Clip'}
                    </span>
                  </>
                )}
              </button>
            </div>

            {lastSubmittedClip && (
              <div className="p-4 rounded-xl bg-emerald-950/40 border border-emerald-700/60 text-xs text-emerald-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start sm:items-center gap-2.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5 sm:mt-0" />
                  <div>
                    <p className="font-semibold text-emerald-300">
                      Clip queued ({lastSubmittedClip.range} • {lastSubmittedClip.modeLabel})!
                    </p>
                    <p className="text-[11px] text-studio-300 mt-0.5">
                      Your URL and preview stay loaded — select new Start/End timestamps above to export another clip.
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {onNavigateToQueue && (
                    <button
                      type="button"
                      onClick={onNavigateToQueue}
                      className="px-3 py-1.5 rounded-lg bg-studio-900 hover:bg-studio-800 border border-studio-700 text-white font-semibold text-[11px] flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5 text-gold-400" />
                      <span>Download Queue</span>
                    </button>
                  )}
                  {onNavigateToHistory && (
                    <button
                      type="button"
                      onClick={onNavigateToHistory}
                      className="px-3 py-1.5 rounded-lg bg-studio-900 hover:bg-studio-800 border border-gold-500/40 text-gold-300 font-semibold text-[11px] flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <History className="w-3.5 h-3.5 text-gold-400" />
                      <span>History</span>
                      <ArrowRight className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Session Export Tracker (live status for multiple clips from this video) */}
            {sessionClips.length > 0 && (
              <div className="p-4 rounded-xl bg-studio-950/70 border border-studio-800 space-y-2.5">
                <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-studio-400">
                  <span>Clips Exported in This Session ({sessionClips.length})</span>
                  <span className="font-normal normal-case text-studio-500">Each export saves to a unique filename</span>
                </div>
                <div className="space-y-1.5">
                  {sessionClips.map((clip, idx) => {
                    const liveQ = queue.find((q) => q.id === clip.id);
                    const liveH = history.find((h) => h.id === clip.id);
                    const itemState = liveQ || liveH;
                    const statusStr = itemState?.status || 'queued';
                    const pct = itemState?.progress_percent || 0;

                    return (
                      <div
                        key={clip.id}
                        className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3 py-2 rounded-lg bg-studio-900/90 border border-studio-800 text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-studio-800 text-gold-300 font-bold shrink-0">
                            #{sessionClips.length - idx}
                          </span>
                          <span className="font-mono text-emerald-300 shrink-0">{clip.range}</span>
                          <span className="text-studio-400 shrink-0">• {clip.modeLabel}</span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {statusStr === 'completed' ? (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-400">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Completed</span>
                            </span>
                          ) : statusStr === 'failed' ? (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-red-400">
                              <AlertCircle className="w-3.5 h-3.5" />
                              <span>Failed</span>
                            </span>
                          ) : statusStr === 'cancelled' ? (
                            <span className="text-[11px] text-studio-400">Cancelled</span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-gold-300">
                              <Loader2 className="w-3 h-3 animate-spin" />
                              <span>{statusStr} {pct > 0 ? `${pct.toFixed(0)}%` : ''}</span>
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
