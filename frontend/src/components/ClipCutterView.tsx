import React, { useState, useEffect, useRef } from 'react';
import {
  Scissors,
  Play,
  Pause,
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
  ExternalLink,
  Sliders,
  ShieldCheck,
  Video,
  Monitor,
  Check
} from 'lucide-react';
import { VideoMetadata, CutMode, ExportMode, ClipEstimateResponse } from '../types';
import { api } from '../api';
import { YouTubePreviewPlayer } from './YouTubePreviewPlayer';

function extractYouTubeVideoId(url: string, fallbackId?: string): string {
  if (fallbackId && /^[a-zA-Z0-9_-]{11}$/.test(fallbackId.trim())) {
    return fallbackId.trim();
  }
  const clean = (url || '').trim();
  const m = clean.match(
    /(?:youtube\.com\/(?:[^\/\n\s]+\/\S+\/|(?:v|e(?:mbed)?)\/|.*[?&]v=)|youtu\.be\/|youtube\.com\/shorts\/)([a-zA-Z0-9_-]{11})/i
  );
  if (m && m[1]) return m[1];
  return fallbackId || '';
}

interface ClipCutterViewProps {
  onClipCreated: () => void;
  onRequireAuth?: () => void;
}

export const ClipCutterView: React.FC<ClipCutterViewProps> = ({
  onClipCreated,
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
  const [exportMode, setExportMode] = useState<ExportMode>('original');
  const [cutMode, setCutMode] = useState<CutMode>('frame_accurate');
  const [outputFormat, setOutputFormat] = useState<'mp4' | 'webm'>('mp4');
  const [selectedQuality, setSelectedQuality] = useState<string>('best');

  // Preview & Video Player State
  const [previewError, setPreviewError] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentPlayTime, setCurrentPlayTime] = useState(0);

  // Cutting Action State
  const [cutting, setCutting] = useState(false);
  const [cutSuccess, setCutSuccess] = useState(false);
  const [validationResult, setValidationResult] = useState<ClipEstimateResponse | null>(null);

  const totalSourceDuration = typeof metadata?.duration === 'number' ? metadata.duration : 0;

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
    setCutSuccess(false);
  };

  const handleAnalyze = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const targetUrl = url.trim();
    if (!targetUrl) {
      setError('Please provide a valid YouTube URL.');
      return;
    }

    setAnalyzing(true);
    setError(null);
    setMetadata(null);
    setValidationResult(null);
    setCutSuccess(false);

    try {
      const data = await api.analyzeUrl(targetUrl);
      setMetadata(data);

      // Default start: 00:00:00, default end: min(video duration, 30s)
      const dur = typeof data.duration === 'number' ? data.duration : 60;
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
    const startStr = getTimestampString(startHours, startMinutes, startSeconds);
    const endStr = getTimestampString(endHours, endMinutes, endSeconds);

    const startSec = getStartTimeSec();
    const endSec = getEndTimeSec();

    let err: string | null = null;
    if (endSec <= startSec) {
      err = 'End timestamp must be strictly after start timestamp.';
    } else if (totalSourceDuration > 0 && endSec > totalSourceDuration) {
      err = `End timestamp exceeds source video duration (${metadata.duration_string || `${totalSourceDuration}s`}).`;
    } else if (endSec - startSec < 1) {
      err = 'Clip length must be at least 1 second.';
    }

    setValidationResult({
      start_seconds: startSec,
      end_seconds: endSec,
      duration_seconds: Math.max(0, endSec - startSec),
      duration_formatted: getTimestampString(
        Math.floor((endSec - startSec) / 3600),
        Math.floor(((endSec - startSec) % 3600) / 60),
        Math.floor((endSec - startSec) % 60)
      ),
      cut_mode: cutMode,
      export_mode: exportMode,
      output_format: exportMode === 'universal' ? 'mp4' : outputFormat,
      is_valid: err === null,
      validation_error: err
    });
  }, [startHours, startMinutes, startSeconds, endHours, endMinutes, endSeconds, cutMode, exportMode, outputFormat, metadata]);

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

    setCutting(true);
    setError(null);
    setCutSuccess(false);

    try {
      const startStr = getTimestampString(startHours, startMinutes, startSeconds);
      const endStr = getTimestampString(endHours, endMinutes, endSeconds);

      await api.createClip({
        url: url.trim(),
        title: metadata.title,
        uploader: metadata.uploader || metadata.channel || '',
        duration: validationResult.duration_seconds,
        thumbnail: metadata.thumbnail || '',
        start_time: startStr,
        end_time: endStr,
        cut_mode: cutMode,
        export_mode: exportMode,
        output_format: exportMode === 'universal' ? 'mp4' : outputFormat,
        selected_quality: selectedQuality
      });

      setCutSuccess(true);
      setTimeout(() => {
        onClipCreated();
      }, 1200);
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
              YouTube Clip Cutter Studio
            </h2>
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-gold-500/20 text-gold-300 border border-gold-500/40">
              ZERO RE-ENCODING
            </span>
          </div>
          <p className="text-xs text-studio-400 mt-1 max-w-2xl leading-relaxed">
            Extract high-precision video segments directly from YouTube without downloading full multi-gigabyte video files. Preserves authentic source resolution (up to 4K) using native FFmpeg stream copying.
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
                    <span>• Duration: {metadata.duration_string}</span>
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
              <div className="text-xs font-mono text-gold-400 font-semibold bg-studio-900 px-2.5 py-1 rounded-lg border border-gold-500/20">
                Segment Length: {validationResult?.duration_formatted || '00:00:30'}
              </div>
            </div>

            {/* Numeric Timestamp Inputs */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {/* Start Time Box */}
              <div className="p-4 rounded-xl bg-studio-900/80 border border-studio-800 space-y-2">
                <label className="text-xs font-bold text-studio-300 flex items-center justify-between">
                  <span>Start Cut Timestamp (HH : MM : SS)</span>
                  <span className="text-[11px] font-mono text-gold-400">
                    {getTimestampString(startHours, startMinutes, startSeconds)}
                  </span>
                </label>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <span className="text-[10px] text-studio-500 block mb-0.5">Hours</span>
                    <input
                      type="number"
                      min={0}
                      value={startHours}
                      onChange={(e) => setStartHours(Math.max(0, parseInt(e.target.value || '0', 10)))}
                      className="w-full px-2.5 py-2 bg-studio-950 border border-studio-700 rounded-lg text-center font-mono text-sm text-white focus:outline-none focus:ring-1 focus:ring-gold-400"
                    />
                  </div>
                  <div>
                    <span className="text-[10px] text-studio-500 block mb-0.5">Minutes</span>
                    <input
                      type="number"
                      min={0}
                      max={59}
                      value={startMinutes}
                      onChange={(e) => setStartMinutes(Math.max(0, Math.min(59, parseInt(e.target.value || '0', 10))))}
                      className="w-full px-2.5 py-2 bg-studio-950 border border-studio-700 rounded-lg text-center font-mono text-sm text-white focus:outline-none focus:ring-1 focus:ring-gold-400"
                    />
                  </div>
                  <div>
                    <span className="text-[10px] text-studio-500 block mb-0.5">Seconds</span>
                    <input
                      type="number"
                      min={0}
                      max={59}
                      value={startSeconds}
                      onChange={(e) => setStartSeconds(Math.max(0, Math.min(59, parseInt(e.target.value || '0', 10))))}
                      className="w-full px-2.5 py-2 bg-studio-950 border border-studio-700 rounded-lg text-center font-mono text-sm text-white focus:outline-none focus:ring-1 focus:ring-gold-400"
                    />
                  </div>
                </div>
              </div>

              {/* End Time Box */}
              <div className="p-4 rounded-xl bg-studio-900/80 border border-studio-800 space-y-2">
                <label className="text-xs font-bold text-studio-300 flex items-center justify-between">
                  <span>End Cut Timestamp (HH : MM : SS)</span>
                  <span className="text-[11px] font-mono text-gold-400">
                    {getTimestampString(endHours, endMinutes, endSeconds)}
                  </span>
                </label>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <span className="text-[10px] text-studio-500 block mb-0.5">Hours</span>
                    <input
                      type="number"
                      min={0}
                      value={endHours}
                      onChange={(e) => setEndHours(Math.max(0, parseInt(e.target.value || '0', 10)))}
                      className="w-full px-2.5 py-2 bg-studio-950 border border-studio-700 rounded-lg text-center font-mono text-sm text-white focus:outline-none focus:ring-1 focus:ring-gold-400"
                    />
                  </div>
                  <div>
                    <span className="text-[10px] text-studio-500 block mb-0.5">Minutes</span>
                    <input
                      type="number"
                      min={0}
                      max={59}
                      value={endMinutes}
                      onChange={(e) => setEndMinutes(Math.max(0, Math.min(59, parseInt(e.target.value || '0', 10))))}
                      className="w-full px-2.5 py-2 bg-studio-950 border border-studio-700 rounded-lg text-center font-mono text-sm text-white focus:outline-none focus:ring-1 focus:ring-gold-400"
                    />
                  </div>
                  <div>
                    <span className="text-[10px] text-studio-500 block mb-0.5">Seconds</span>
                    <input
                      type="number"
                      min={0}
                      max={59}
                      value={endSeconds}
                      onChange={(e) => setEndSeconds(Math.max(0, Math.min(59, parseInt(e.target.value || '0', 10))))}
                      className="w-full px-2.5 py-2 bg-studio-950 border border-studio-700 rounded-lg text-center font-mono text-sm text-white focus:outline-none focus:ring-1 focus:ring-gold-400"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Interactive Timeline Range Sliders */}
            {totalSourceDuration > 0 && (
              <div className="space-y-3 pt-2">
                <div className="flex items-center justify-between text-xs text-studio-400">
                  <span>Interactive Timeline Range (0s to {totalSourceDuration}s)</span>
                  <span className="font-mono text-studio-300">
                    {getStartTimeSec()}s — {getEndTimeSec()}s
                  </span>
                </div>
                <div className="space-y-2">
                  <div className="flex items-center gap-3">
                    <span className="text-[11px] font-mono text-studio-500 w-12">Start:</span>
                    <input
                      type="range"
                      min={0}
                      max={totalSourceDuration}
                      value={getStartTimeSec()}
                      onChange={handleRangeStartChange}
                      className="w-full accent-gold-500 cursor-pointer"
                    />
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-[11px] font-mono text-studio-500 w-12">End:</span>
                    <input
                      type="range"
                      min={0}
                      max={totalSourceDuration}
                      value={getEndTimeSec()}
                      onChange={handleRangeEndChange}
                      className="w-full accent-gold-500 cursor-pointer"
                    />
                  </div>
                </div>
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

          {/* Live YouTube Clip Preview Player */}
          {metadata && (
            <YouTubePreviewPlayer
              videoId={extractYouTubeVideoId(url, metadata.id)}
              startSeconds={getStartTimeSec()}
              endSeconds={getEndTimeSec()}
              durationFormatted={validationResult?.duration_formatted || getTimestampString(0, 0, currentDurationSec)}
              startFormatted={getTimestampString(startHours, startMinutes, startSeconds)}
              endFormatted={getTimestampString(endHours, endMinutes, endSeconds)}
            />
          )}

          {/* Processing Engine & Quality Settings */}
          <div className="rounded-2xl glass-panel p-6 border border-studio-800 space-y-6">
            <div className="flex items-center gap-2 pb-3 border-b border-studio-800">
              <Sliders className="w-4 h-4 text-gold-400" />
              <h3 className="text-sm font-bold text-white">Engine Processing & Output Settings</h3>
            </div>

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
                className="px-6 py-2.5 rounded-xl bg-gradient-to-r from-gold-500 to-gold-600 hover:from-gold-400 hover:to-gold-500 text-charcoal-950 font-bold text-xs shadow-lg shadow-gold-500/20 flex items-center gap-2 transition-all disabled:opacity-50"
              >
                {cutting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Processing Clip...</span>
                  </>
                ) : (
                  <>
                    <Scissors className="w-4 h-4 font-bold" />
                    <span>Create Video Clip</span>
                  </>
                )}
              </button>
            </div>

            {cutSuccess && (
              <div className="p-3.5 rounded-xl bg-emerald-950/40 border border-emerald-800/60 text-xs text-emerald-300 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                <span>Clip created and added to your download queue! Redirecting...</span>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
