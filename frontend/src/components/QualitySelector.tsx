import React, { useState } from 'react';
import {
  Download,
  Film,
  Scissors,
  Music,
  Clock,
  User,
  Eye,
  Calendar,
  Check,
  Info,
  Loader2,
  Sparkles
} from 'lucide-react';
import { VideoMetadata, DownloadMode, AudioFormat } from '../types';
import { api } from '../api';

interface QualitySelectorProps {
  metadata: VideoMetadata;
  onDownloadStarted: () => void;
}

export const QualitySelector: React.FC<QualitySelectorProps> = ({
  metadata,
  onDownloadStarted
}) => {
  const [selectedQuality, setSelectedQuality] = useState<string>(
    metadata.available_resolutions[0]?.value || 'best'
  );
  const [downloadMode, setDownloadMode] = useState<DownloadMode>('original');
  const [audioFormat, setAudioFormat] = useState<AudioFormat>('mp3');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const handleStartDownload = async () => {
    if (submitting) return; // Prevent duplicate submissions
    setSubmitting(true);
    setSubmitError(null);
    try {
      await api.createDownload({
        url: metadata.url,
        title: metadata.title,
        uploader: metadata.uploader || metadata.channel,
        duration: metadata.duration,
        thumbnail: metadata.thumbnail,
        selected_quality: selectedQuality,
        download_mode: downloadMode,
        audio_format: audioFormat
      });
      // Switch view to Queue tab immediately
      onDownloadStarted();
    } catch (err: any) {
      setSubmitError(err.message || 'Failed to queue download.');
      setSubmitting(false);
    }
  };

  return (
    <div className="rounded-2xl glass-panel p-6 shadow-2xl space-y-8 animate-fadeIn">
      {/* Video Overview Card */}
      <div className="flex flex-col md:flex-row gap-6 items-start pb-6 border-b border-studio-800">
        {metadata.thumbnail ? (
          <div className="relative w-full md:w-72 aspect-video rounded-xl overflow-hidden bg-studio-900 border border-studio-800 shrink-0 shadow-lg">
            <img
              src={metadata.thumbnail}
              alt={metadata.title}
              className="w-full h-full object-cover"
              loading="lazy"
            />
            {metadata.duration_string && (
              <div className="absolute bottom-2 right-2 px-2 py-0.5 rounded bg-black/80 backdrop-blur-md text-xs font-mono font-semibold text-white">
                {metadata.duration_string}
              </div>
            )}
          </div>
        ) : null}

        <div className="space-y-3 flex-1">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-studio-800/80 border border-studio-700/60 text-xs font-medium text-studio-300">
            <Sparkles className="w-3.5 h-3.5 text-brand-accent" />
            <span>Streams Detected ({metadata.raw_formats_count} variations)</span>
          </div>
          <h3 className="text-lg md:text-xl font-bold text-white leading-snug line-clamp-2">
            {metadata.title}
          </h3>

          <div className="flex flex-wrap items-center gap-4 text-xs text-studio-400">
            {metadata.uploader && (
              <div className="flex items-center gap-1.5">
                <User className="w-3.5 h-3.5 text-studio-500" />
                <span className="text-studio-300 font-medium">{metadata.uploader}</span>
              </div>
            )}
            {metadata.duration_string && (
              <div className="flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-studio-500" />
                <span>{metadata.duration_string}</span>
              </div>
            )}
            {metadata.view_count !== null && metadata.view_count !== undefined && (
              <div className="flex items-center gap-1.5">
                <Eye className="w-3.5 h-3.5 text-studio-500" />
                <span>{metadata.view_count.toLocaleString()} views</span>
              </div>
            )}
            {metadata.upload_date && (
              <div className="flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-studio-500" />
                <span>{metadata.upload_date}</span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Download Mode Selection */}
      <div className="space-y-3">
        <label className="block text-sm font-bold text-white tracking-tight">
          1. Select Processing Mode
        </label>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {/* Mode 1: Original Quality */}
          <button
            type="button"
            onClick={() => setDownloadMode('original')}
            className={`p-4 rounded-xl text-left border transition-all ${
              downloadMode === 'original'
                ? 'bg-gold-500/10 border-gold-500 text-white shadow-lg shadow-gold-500/10 ring-1 ring-gold-500/50'
                : 'bg-studio-900/60 border-studio-800 text-studio-300 hover:border-studio-700'
            }`}
          >
            <div className="flex items-center justify-between mb-2">
              <div className="p-2 rounded-lg bg-gold-500/20 text-gold-400">
                <Film className="w-4 h-4" />
              </div>
              {downloadMode === 'original' && <Check className="w-4 h-4 text-gold-400" />}
            </div>
            <div className="font-bold text-sm text-white">Original Quality</div>
            <p className="text-xs text-studio-400 mt-1 leading-relaxed">
              Best native streams merged with FFmpeg into MP4 without re-encoding. Highest speed and original fidelity.
            </p>
          </button>

          {/* Mode 2: Editing Mode */}
          <button
            type="button"
            onClick={() => setDownloadMode('editing')}
            className={`p-4 rounded-xl text-left border transition-all ${
              downloadMode === 'editing'
                ? 'bg-purple-500/10 border-purple-500 text-white shadow-lg shadow-purple-500/10 ring-1 ring-purple-500'
                : 'bg-studio-900/60 border-studio-800 text-studio-300 hover:border-studio-700'
            }`}
          >
            <div className="flex items-center justify-between mb-2">
              <div className="p-2 rounded-lg bg-purple-500/20 text-purple-400">
                <Scissors className="w-4 h-4" />
              </div>
              {downloadMode === 'editing' && <Check className="w-4 h-4 text-purple-400" />}
            </div>
            <div className="font-bold text-sm text-white">Editing Mode (NLE)</div>
            <p className="text-xs text-studio-400 mt-1 leading-relaxed">
              DaVinci Resolve & Premiere Pro optimized. Transcoded to standard H.264 / AAC 48kHz stereo. No missing audio/codec errors.
            </p>
          </button>

          {/* Mode 3: Audio Only */}
          <button
            type="button"
            onClick={() => {
              setDownloadMode('audio');
              setSelectedQuality('audio');
            }}
            className={`p-4 rounded-xl text-left border transition-all ${
              downloadMode === 'audio'
                ? 'bg-brand-emerald/10 border-brand-emerald text-white shadow-lg shadow-brand-emerald/10 ring-1 ring-brand-emerald'
                : 'bg-studio-900/60 border-studio-800 text-studio-300 hover:border-studio-700'
            }`}
          >
            <div className="flex items-center justify-between mb-2">
              <div className="p-2 rounded-lg bg-brand-emerald/20 text-brand-emerald">
                <Music className="w-4 h-4" />
              </div>
              {downloadMode === 'audio' && <Check className="w-4 h-4 text-brand-emerald" />}
            </div>
            <div className="font-bold text-sm text-white">Audio Only</div>
            <p className="text-xs text-studio-400 mt-1 leading-relaxed">
              Extract high-bitrate soundtrack only. Converted to MP3, M4A, or uncompressed WAV.
            </p>
          </button>
        </div>

        {/* Editing mode trade-off explanation */}
        {downloadMode === 'editing' && (
          <div className="p-3.5 rounded-xl bg-purple-950/30 border border-purple-800/40 text-xs text-purple-200 flex items-start gap-2.5">
            <Info className="w-4 h-4 text-purple-400 shrink-0 mt-0.5" />
            <div className="leading-relaxed">
              <span className="font-semibold text-purple-100">DaVinci Resolve / NLE Compatibility:</span> Many YouTube videos are stored in VP9/AV1 video and Opus audio formats, which Windows video editors often cannot read or play silently. Editing Mode transcodes them to standard <span className="font-mono text-purple-300">H.264 (YUV420p, CRF 18)</span> with <span className="font-mono text-purple-300">AAC 192k 48kHz</span> audio. Processing takes slightly longer during download, but files import smoothly without stutter or missing audio.
            </div>
          </div>
        )}
      </div>

      {/* Quality Selection Grid */}
      {downloadMode !== 'audio' && (
        <div className="space-y-3">
          <label className="block text-sm font-bold text-white tracking-tight">
            2. Choose Target Resolution
          </label>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
            {metadata.available_resolutions
              .filter((res) => res.value !== 'audio')
              .map((res) => {
                const active = selectedQuality === res.value;
                return (
                  <button
                    key={res.value}
                    type="button"
                    onClick={() => setSelectedQuality(res.value)}
                    className={`p-3.5 rounded-xl text-left border transition-all ${
                      active
                        ? 'bg-studio-800 border-white text-white shadow-md'
                        : 'bg-studio-900/40 border-studio-800 text-studio-300 hover:border-studio-700'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-sm">{res.label}</span>
                      {active && <Check className="w-3.5 h-3.5 text-brand-accent" />}
                    </div>
                    {res.fps && (
                      <span className="text-[11px] text-studio-400 block mt-0.5">
                        {Math.round(res.fps)} fps
                      </span>
                    )}
                    {res.note && (
                      <span className="text-[10px] text-studio-500 block mt-1">
                        {res.note}
                      </span>
                    )}
                  </button>
                );
              })}
          </div>
        </div>
      )}

      {/* Audio Format Selector if Audio Mode */}
      {downloadMode === 'audio' && (
        <div className="space-y-3">
          <label className="block text-sm font-bold text-white tracking-tight">
            2. Audio File Format
          </label>
          <div className="grid grid-cols-3 gap-3">
            {(['mp3', 'm4a', 'wav'] as AudioFormat[]).map((fmt) => {
              const active = audioFormat === fmt;
              return (
                <button
                  key={fmt}
                  type="button"
                  onClick={() => setAudioFormat(fmt)}
                  className={`p-3.5 rounded-xl text-center border font-mono font-bold uppercase transition-all ${
                    active
                      ? 'bg-brand-emerald/15 border-brand-emerald text-brand-emerald shadow-sm'
                      : 'bg-studio-900/40 border-studio-800 text-studio-400 hover:text-studio-200'
                  }`}
                >
                  {fmt}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Error alert */}
      {submitError && (
        <div className="p-3.5 rounded-xl bg-red-950/40 border border-red-800/60 text-xs text-red-300">
          {submitError}
        </div>
      )}

      {/* Action Button */}
      <div className="flex justify-end pt-2">
        <button
          type="button"
          onClick={handleStartDownload}
          disabled={submitting}
          className="w-full md:w-auto px-8 py-3.5 rounded-xl bg-gradient-to-r from-gold-500 via-gold-400 to-gold-600 hover:from-gold-400 hover:to-gold-500 font-bold text-sm text-charcoal-950 shadow-xl shadow-gold-500/20 flex items-center justify-center gap-2 transition-all disabled:opacity-50 cursor-pointer"
        >
          {submitting ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin text-charcoal-950" />
              <span>Preparing Download...</span>
            </>
          ) : (
            <>
              <Download className="w-4 h-4 text-charcoal-950" />
              <span>Start Download</span>
            </>
          )}
        </button>
      </div>
    </div>
  );
};
