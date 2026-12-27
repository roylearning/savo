import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useIsPresent } from 'motion/react';
import {
  Activity,
  ArrowRight,
  Check,
  ClipboardPaste,
  Download,
  Film,
  Headphones,
  Link2,
  Loader2,
  Scissors,
  X,
} from 'lucide-react';
import type {
  AudioFormat,
  MediaMode,
  SavoSettings,
  VideoFormat,
  VideoMetadata,
  VideoResolution,
} from '../types/savo';
import type { ResolvedTheme } from '../utils/theme';
import {
  estimateFileSizeMB,
  formatDuration,
  formatFileSize,
  sanitizeFilename,
} from '../utils/mediaParser';
import { MOCK_VIDEO_CATALOG } from '../data/mockCatalog';
import {
  LIQUID_CONTENT_TRANSITION,
  LiquidSegmentedControl,
} from './LiquidSegmentedControl';
const MODE_OPTIONS: Array<{
  value: MediaMode;
  label: string;
  icon: React.ReactNode;
}> = [
  {
    value: 'video',
    label: 'Video',
    icon: <Film className="h-3.5 w-3.5" />,
  },
  {
    value: 'audio',
    label: 'Audio',
    icon: <Headphones className="h-3.5 w-3.5" />,
  },
];

const VIDEO_FORMAT_OPTIONS: Array<{
  value: VideoFormat;
  label: string;
  mono: boolean;
}> = [
  { value: 'MP4', label: 'MP4', mono: true },
  { value: 'MKV', label: 'MKV', mono: true },
  { value: 'WebM', label: 'WebM', mono: true },
];

const AUDIO_FORMAT_OPTIONS: Array<{
  value: AudioFormat;
  label: string;
  mono: boolean;
}> = [
  { value: 'FLAC', label: 'FLAC', mono: true },
  { value: 'WAV', label: 'WAV', mono: true },
  { value: 'M4A', label: 'M4A', mono: true },
  { value: 'MP3', label: 'MP3', mono: true },
];

const PlatformSpheresScene = lazy(() => import('./PlatformSpheresScene'));

interface HomeSectionProps {
  urlInput: string;
  onUrlChange: (val: string) => void;
  urlInputRef: React.RefObject<HTMLInputElement | null>;
  activeVideo: VideoMetadata | null;
  isAnalyzing: boolean;
  errorMsg: string | null;
  onAnalyze: (overrideUrl?: string) => void;
  onClear: () => void;
  onStartDownload: (params: {
    video: VideoMetadata;
    mode: MediaMode;
    resolution: VideoResolution;
    format: VideoFormat | AudioFormat;
    sizeMB: number;
  }) => void;
  downloadState: {
    status: 'idle' | 'downloading' | 'complete';
    progress: number;
    label: string;
  };
  settings: SavoSettings;
  resolvedTheme: ResolvedTheme;
  effectiveReduceMotion: boolean;
  onOpenAnalyzer: () => void;
  onOpenCutter: () => void;
}

export function HomeSection({
  urlInput,
  onUrlChange,
  urlInputRef,
  activeVideo,
  isAnalyzing,
  errorMsg,
  onAnalyze,
  onClear,
  onStartDownload,
  downloadState,
  settings,
  resolvedTheme,
  effectiveReduceMotion,
  onOpenAnalyzer,
  onOpenCutter,
}: HomeSectionProps) {
  const isPresent = useIsPresent();
  const [mode, setMode] = useState<MediaMode>('video');
  const [resolution, setResolution] = useState<VideoResolution>(
    settings.defaultResolution,
  );
  const [videoFormat, setVideoFormat] = useState<VideoFormat>(
    settings.defaultVideoFormat,
  );
  const [audioFormat, setAudioFormat] = useState<AudioFormat>(
    settings.defaultAudioFormat,
  );
  const [thumbFailed, setThumbFailed] = useState(false);
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== 'undefined' && window.matchMedia
      ? window.matchMedia('(min-width: 1024px)').matches
      : true,
  );
  const resultRef = useRef<HTMLDivElement | null>(null);
  const sphereAnchorRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!window.matchMedia) return;
    const mql = window.matchMedia('(min-width: 1024px)');
    const sync = () => setIsDesktop(mql.matches);
    sync();
    mql.addEventListener('change', sync);
    return () => mql.removeEventListener('change', sync);
  }, []);

  useEffect(() => {
    setResolution(settings.defaultResolution);
  }, [settings.defaultResolution]);

  useEffect(() => {
    setVideoFormat(settings.defaultVideoFormat);
  }, [settings.defaultVideoFormat]);

  useEffect(() => {
    setAudioFormat(settings.defaultAudioFormat);
  }, [settings.defaultAudioFormat]);

  useEffect(() => {
    setThumbFailed(false);
    if (activeVideo && !activeVideo.availableResolutions.includes(resolution)) {
      setResolution(activeVideo.availableResolutions[0]);
    }
  }, [activeVideo, resolution]);

  const estimatedSizeMB = useMemo(() => {
    if (!activeVideo) return 0;
    return estimateFileSizeMB({
      durationSec: activeVideo.durationSec,
      mode,
      resolution,
      videoFormat,
      audioFormat,
    });
  }, [activeVideo, mode, resolution, videoFormat, audioFormat]);

  const activeFormat = mode === 'video' ? videoFormat : audioFormat;

  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text && text.trim()) {
        onUrlChange(text.trim());
        urlInputRef.current?.focus();
        return;
      }
    } catch {
      // Clipboard API may be blocked in sandboxed preview iframes
    }
    onUrlChange(MOCK_VIDEO_CATALOG[0].url);
    urlInputRef.current?.focus();
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onAnalyze();
  };

  const handleDownloadClick = () => {
    if (!activeVideo || downloadState.status === 'downloading') return;
    onStartDownload({
      video: activeVideo,
      mode,
      resolution,
      format: activeFormat,
      sizeMB: estimatedSizeMB,
    });
  };

  return (
    <section
      aria-label="Cinematic Downloader"
      className="mx-auto flex min-h-[calc(100vh-4rem)] w-full max-w-[1440px] flex-col justify-between px-4 pb-8 pt-6 sm:px-8 lg:px-12 lg:pt-8"
    >
      {/* Hero Stage */}
      <div className="grid grid-cols-1 items-center gap-6 lg:grid-cols-12">
        <div className={settings.enable3DPrism ? 'lg:col-span-8' : 'lg:col-span-12'}>
          <motion.div
            initial={effectiveReduceMotion ? { opacity: 0 } : { opacity: 0, y: 10 }}
            animate={effectiveReduceMotion ? { opacity: 1 } : { opacity: 1, y: 0 }}
            transition={{ duration: effectiveReduceMotion ? 0.12 : 0.4, ease: [0.22, 1, 0.36, 1] }}
            className={settings.enable3DPrism ? 'max-w-2xl' : 'max-w-3xl'}
          >
            {activeVideo && (
              <p
                className="mb-2 text-xs font-semibold tracking-wide"
                style={{ color: 'var(--savo-accent)' }}
              >
                {activeVideo.platformName} · {formatDuration(activeVideo.durationSec)} · {activeVideo.viewsLabel}
              </p>
            )}
            <h1
              className={`font-display font-semibold leading-[1.05] tracking-[-0.03em] [text-wrap:balance] transition-all duration-300 ${
                activeVideo
                  ? 'text-[clamp(1.75rem,3vw,2.6rem)]'
                  : 'text-[clamp(2.55rem,5.2vw,4.6rem)]'
              }`}
              style={{ color: 'var(--savo-ink)' }}
            >
              {activeVideo ? activeVideo.title : 'Save What You Love.'}
            </h1>
            <p
              className="mt-3 max-w-lg text-sm leading-relaxed sm:text-base"
              style={{ color: 'var(--savo-ink-secondary)' }}
            >
              {activeVideo
                ? `${activeVideo.channel} · ${activeVideo.fps} fps · ${activeVideo.colorSpace}`
                : 'Paste a supported link to preview, inspect, and export.'}
            </p>
          </motion.div>

          {/* Apple-inspired 3D glass URL bar */}
          <motion.form
            onSubmit={handleSubmit}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45, delay: 0.05, ease: [0.16, 1, 0.3, 1] }}
            className="mt-7 w-full max-w-3xl"
            noValidate
          >
            <div className="savo-glass-input flex flex-col gap-2 rounded-[22px] p-2 sm:flex-row sm:items-center">
              <div className="flex min-w-0 flex-1 items-center gap-3 px-2 py-1">
                <span
                  className="savo-icon-glass inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl"
                  aria-hidden="true"
                >
                  <Link2 className="h-4 w-4" style={{ color: 'var(--savo-accent)' }} />
                </span>
                <label htmlFor="savo-url-input" className="sr-only">
                  Video URL
                </label>
                <input
                  ref={urlInputRef}
                  id="savo-url-input"
                  type="url"
                  value={urlInput}
                  onChange={(e) => onUrlChange(e.target.value)}
                  placeholder="Paste YouTube, Vimeo, TikTok, or X URL"
                  autoComplete="off"
                  spellCheck={false}
                  className="w-full min-w-0 bg-transparent font-mono text-sm placeholder:font-sans focus:outline-none sm:text-[15px]"
                  style={{ color: 'var(--savo-ink)' }}
                />
                {urlInput && (
                  <button
                    type="button"
                    onClick={onClear}
                    aria-label="Clear URL"
                    className="savo-icon-glass inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-2 sm:pr-0.5">
                <button
                  type="button"
                  onClick={handlePaste}
                  aria-label="Paste URL from clipboard"
                  className="savo-btn-glass inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-2xl px-4 text-sm font-medium whitespace-nowrap sm:flex-none"
                >
                  <ClipboardPaste className="h-4 w-4 shrink-0" />
                  <span>Paste</span>
                </button>
                <button
                  type="submit"
                  disabled={isAnalyzing}
                  className="savo-btn-primary inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-2xl px-6 text-sm font-semibold whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-70 sm:flex-none"
                >
                  {isAnalyzing ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Analyzing</span>
                    </>
                  ) : (
                    <>
                      <span>Analyze</span>
                      <ArrowRight className="h-4 w-4" />
                    </>
                  )}
                </button>
              </div>
            </div>

            {errorMsg && (
              <p role="alert" className="mt-2.5 px-2 text-xs font-medium text-amber-600 dark:text-amber-300">
                {errorMsg}
              </p>
            )}

            {/* Quick sample links */}
            <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 px-1 text-xs">
              <span style={{ color: 'var(--savo-ink-muted)' }}>Samples:</span>
              {MOCK_VIDEO_CATALOG.slice(0, 4).map((sample) => {
                const isSelected = activeVideo?.thumbnail === sample.thumbnail;
                return (
                  <button
                    key={sample.id}
                    type="button"
                    onClick={() => {
                      onUrlChange(sample.url);
                      onAnalyze(sample.url);
                    }}
                    className={`shrink-0 whitespace-nowrap py-0.5 text-xs font-medium underline-offset-4 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--savo-accent)] ${
                      isSelected ? 'underline' : 'hover:underline'
                    }`}
                    style={{
                      color: isSelected
                        ? 'var(--savo-accent)'
                        : 'var(--savo-ink-secondary)',
                    }}
                  >
                    {sample.id === 'tokyo-expressway'
                      ? 'Tokyo Night'
                      : sample.id === 'iceland-glacier'
                        ? 'Iceland Glacier'
                        : sample.id === 'analog-studio'
                          ? 'Analog Studio'
                          : 'Concrete Atrium'}
                  </button>
                );
              })}
            </div>
          </motion.form>
        </div>

        {/* Invisible layout spacer anchoring the full-viewport 3D floating sphere layer */}
        {settings.enable3DPrism && (
          <div
            ref={sphereAnchorRef}
            data-testid="savo-sphere-anchor"
            className="pointer-events-none flex h-[220px] w-full items-center justify-center sm:h-[250px] lg:col-span-4 lg:h-[340px] xl:h-[380px]"
            aria-hidden="true"
          >
            {isPresent && (
              <Suspense fallback={null}>
                <PlatformSpheresScene
                  reduceMotion={effectiveReduceMotion}
                  isAnalyzing={isAnalyzing}
                  theme={resolvedTheme}
                  compact={!isDesktop}
                  anchorRef={sphereAnchorRef}
                />
              </Suspense>
            )}
          </div>
        )}
      </div>

      {/* Video Information Glass Panel / Skeleton / Demo Cards */}
      <div ref={resultRef} className="mt-6 w-full">
        <AnimatePresence mode="wait">
          {isAnalyzing ? (
            <motion.div
              key="analyzing"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.16, ease: 'easeOut' }}
              className="savo-glass savo-shimmer grid grid-cols-1 gap-6 rounded-[28px] p-5 lg:grid-cols-12"
              aria-live="polite"
            >
              <div className="aspect-video rounded-2xl bg-[var(--savo-surface-subtle)] lg:col-span-4" />
              <div className="flex flex-col justify-between gap-4 lg:col-span-8">
                <div className="space-y-3">
                  <div className="h-3 w-36 rounded-full bg-[var(--savo-surface-subtle)]" />
                  <div className="h-6 w-4/5 rounded-full bg-[var(--savo-surface-subtle)]" />
                  <div className="h-4 w-2/3 rounded-full bg-[var(--savo-surface-subtle)]" />
                </div>
                <div className="flex flex-wrap gap-3">
                  <div className="h-10 w-28 rounded-2xl bg-[var(--savo-surface-subtle)]" />
                  <div className="h-10 w-28 rounded-2xl bg-[var(--savo-surface-subtle)]" />
                  <div className="h-10 w-40 rounded-2xl bg-[var(--savo-accent-soft)]" />
                </div>
              </div>
            </motion.div>
          ) : activeVideo ? (
            <motion.div
              key={activeVideo.id}
              data-testid="video-info-panel"
              initial={{ opacity: 0, y: 14, scale: 0.99 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
              className="savo-glass savo-lg-track rounded-[28px] p-5 sm:p-6"
            >
              <div className="grid grid-cols-1 items-stretch gap-6 lg:grid-cols-12">
                {/* Thumbnail Preview */}
                <div className="lg:col-span-4">
                  <div className="savo-media-frame relative h-full min-h-[190px] overflow-hidden rounded-2xl bg-slate-900 aspect-video lg:aspect-auto">
                    {!thumbFailed ? (
                      <img
                        src={activeVideo.thumbnail}
                        alt={activeVideo.title}
                        referrerPolicy="no-referrer"
                        onError={() => setThumbFailed(true)}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-slate-800 to-slate-950 p-4 text-center">
                        <Film className="mb-2 h-8 w-8 text-cyan-300/70" />
                        <span className="text-xs text-slate-300">
                          {activeVideo.platformName}
                        </span>
                      </div>
                    )}
                    <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-transparent" />
                    <div className="absolute bottom-3 left-3.5 right-3.5 flex items-center justify-between text-xs font-medium text-white">
                      <span>{activeVideo.platformName}</span>
                      <span className="font-mono tabular-nums">
                        {formatDuration(activeVideo.durationSec)}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Controls & Compact Metadata */}
                <div className="flex flex-col justify-between gap-5 lg:col-span-8">
                  <div className="space-y-2">
                    <div
                      className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs"
                      style={{ color: 'var(--savo-ink-muted)' }}
                    >
                      <span className="font-mono tabular-nums">{activeVideo.fps} fps</span>
                      <span aria-hidden="true">·</span>
                      <span>{activeVideo.colorSpace}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{activeVideo.codec}</span>
                      <span aria-hidden="true">·</span>
                      <span>{activeVideo.audioChannels}</span>
                    </div>
                    <p
                      className="text-sm leading-relaxed"
                      style={{ color: 'var(--savo-ink-secondary)' }}
                    >
                      {activeVideo.description}
                    </p>
                  </div>

                  {/* Mode / Resolution / Format */}
                  <div
                    className="grid grid-cols-1 gap-4 pt-5 sm:grid-cols-12"
                    style={{ borderTop: '1px solid var(--savo-divider)' }}
                  >
                    <div className="sm:col-span-3">
                      <span
                        className="mb-2 block text-xs font-medium"
                        style={{ color: 'var(--savo-ink-muted)' }}
                      >
                        Mode
                      </span>
                      <LiquidSegmentedControl
                        layoutId="home-mode"
                        options={MODE_OPTIONS}
                        value={mode}
                        onChange={setMode}
                        ariaLabel="Stream mode"
                        role="tablist"
                        fullWidth
                        reduceMotion={effectiveReduceMotion}
                      />
                    </div>

                    <div className="sm:col-span-5">
                      <span
                        className="mb-2 block text-xs font-medium"
                        style={{ color: 'var(--savo-ink-muted)' }}
                      >
                        {mode === 'video' ? 'Resolution' : 'Source Audio'}
                      </span>
                      {mode === 'video' ? (
                        <motion.div
                          key="home-res-group"
                          initial={effectiveReduceMotion ? { opacity: 0.9 } : { opacity: 0.45, y: 4 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={effectiveReduceMotion ? { duration: 0.01 } : LIQUID_CONTENT_TRANSITION}
                        >
                          <LiquidSegmentedControl
                            layoutId="home-resolution"
                            options={activeVideo.availableResolutions.map((res) => ({
                              value: res,
                              label: res,
                              mono: true,
                            }))}
                            value={resolution}
                            onChange={setResolution}
                            ariaLabel="Select resolution"
                            role="radiogroup"
                            compact
                            size="sm"
                            accentSelected
                            reduceMotion={effectiveReduceMotion}
                          />
                        </motion.div>
                      ) : (
                        <motion.p
                          key="home-audio-codec"
                          initial={effectiveReduceMotion ? { opacity: 0.9 } : { opacity: 0.45, y: 4 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={effectiveReduceMotion ? { duration: 0.01 } : LIQUID_CONTENT_TRANSITION}
                          className="savo-glass-well flex min-h-[42px] items-center rounded-full px-4 font-mono text-xs"
                          style={{ color: 'var(--savo-ink)' }}
                        >
                          {activeVideo.audioCodec}
                        </motion.p>
                      )}
                    </div>

                    <div className="sm:col-span-4">
                      <span
                        className="mb-2 block text-xs font-medium"
                        style={{ color: 'var(--savo-ink-muted)' }}
                      >
                        Format
                      </span>
                      {mode === 'video' ? (
                        <motion.div
                          key="home-video-fmt"
                          initial={effectiveReduceMotion ? { opacity: 0.9 } : { opacity: 0.45, y: 4 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={effectiveReduceMotion ? { duration: 0.01 } : LIQUID_CONTENT_TRANSITION}
                        >
                          <LiquidSegmentedControl
                            layoutId="home-video-format"
                            options={VIDEO_FORMAT_OPTIONS}
                            value={videoFormat}
                            onChange={setVideoFormat}
                            ariaLabel="Select video format"
                            role="radiogroup"
                            compact
                            size="sm"
                            accentSelected
                            reduceMotion={effectiveReduceMotion}
                          />
                        </motion.div>
                      ) : (
                        <motion.div
                          key="home-audio-fmt"
                          initial={effectiveReduceMotion ? { opacity: 0.9 } : { opacity: 0.45, y: 4 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={effectiveReduceMotion ? { duration: 0.01 } : LIQUID_CONTENT_TRANSITION}
                        >
                          <LiquidSegmentedControl
                            layoutId="home-audio-format"
                            options={AUDIO_FORMAT_OPTIONS}
                            value={audioFormat}
                            onChange={setAudioFormat}
                            ariaLabel="Select audio format"
                            role="radiogroup"
                            compact
                            size="sm"
                            accentSelected
                            reduceMotion={effectiveReduceMotion}
                          />
                        </motion.div>
                      )}
                    </div>
                  </div>

                  {/* Primary Action Bar */}
                  <div
                    className="flex flex-col gap-4 pt-5 sm:flex-row sm:items-center sm:justify-between"
                    style={{ borderTop: '1px solid var(--savo-divider)' }}
                  >
                    <div className="min-w-0">
                      <p
                        className="truncate font-mono text-xs font-medium"
                        style={{ color: 'var(--savo-ink)' }}
                      >
                        {sanitizeFilename(activeVideo.title, activeFormat)}
                      </p>
                      <p
                        className="mt-0.5 text-xs tabular-nums"
                        style={{ color: 'var(--savo-ink-muted)' }}
                      >
                        {formatFileSize(estimatedSizeMB)} ·{' '}
                        {mode === 'video' ? `${resolution} ${videoFormat}` : audioFormat}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={onOpenAnalyzer}
                        className="savo-btn-glass inline-flex min-h-[44px] items-center justify-center gap-2 rounded-2xl px-4 text-sm font-medium whitespace-nowrap"
                      >
                        <Activity className="h-4 w-4" />
                        <span>Inspect</span>
                      </button>
                      <button
                        type="button"
                        onClick={onOpenCutter}
                        className="savo-btn-glass inline-flex min-h-[44px] items-center justify-center gap-2 rounded-2xl px-4 text-sm font-medium whitespace-nowrap"
                      >
                        <Scissors className="h-4 w-4" />
                        <span>Trim</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleDownloadClick}
                        disabled={downloadState.status === 'downloading'}
                        className="savo-btn-primary inline-flex min-h-[44px] items-center justify-center gap-2 rounded-2xl px-6 text-sm font-semibold whitespace-nowrap disabled:opacity-80"
                      >
                        {downloadState.status === 'complete' ? (
                          <>
                            <Check className="h-4 w-4" />
                            <span>Saved</span>
                          </>
                        ) : downloadState.status === 'downloading' ? (
                          <>
                            <Loader2 className="h-4 w-4 animate-spin" />
                            <span className="font-mono tabular-nums">
                              {downloadState.progress}%
                            </span>
                          </>
                        ) : (
                          <>
                            <Download className="h-4 w-4" />
                            <span>Download</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  {downloadState.status !== 'idle' && (
                    <div className="space-y-1.5" aria-live="polite">
                      <div
                        className="flex items-center justify-between text-xs"
                        style={{ color: 'var(--savo-ink-secondary)' }}
                      >
                        <span>{downloadState.label}</span>
                        <span className="font-mono tabular-nums">
                          {downloadState.progress}%
                        </span>
                      </div>
                      <div
                        className="savo-glass-well h-2 w-full overflow-hidden rounded-full"
                      >
                        <motion.div
                          initial={{ width: 0 }}
                          animate={{ width: `${downloadState.progress}%` }}
                          transition={{ duration: 0.22, ease: 'easeOut' }}
                          className="savo-glass-bar h-full rounded-full"
                          style={{ background: 'var(--savo-btn-primary-bg)' }}
                        />
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </motion.div>
          ) : (
            <motion.div
              key="idle-showcase"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
              className="space-y-3"
            >
              <div className="flex items-center justify-between px-1">
                <p
                  className="text-xs font-medium"
                  style={{ color: 'var(--savo-ink-secondary)' }}
                >
                  Demo Scenes
                </p>
                <p
                  className="text-xs"
                  style={{ color: 'var(--savo-ink-muted)' }}
                >
                  Simulated preview
                </p>
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {MOCK_VIDEO_CATALOG.slice(0, 4).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onUrlChange(item.url);
                      onAnalyze(item.url);
                    }}
                    className="savo-glass savo-glass-hover savo-lg-track group overflow-hidden rounded-[24px] text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--savo-accent)]"
                  >
                    <div className="relative aspect-video w-full overflow-hidden bg-slate-900">
                      <img
                        src={item.thumbnail}
                        alt={item.title}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/10 to-transparent" />
                      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-px bg-white/20" />
                      <span className="absolute bottom-2.5 right-3 font-mono text-[11px] font-medium text-white tabular-nums drop-shadow-sm">
                        {formatDuration(item.durationSec)}
                      </span>
                    </div>
                    <div className="p-4">
                      <p
                        className="line-clamp-1 font-display text-sm font-semibold"
                        style={{ color: 'var(--savo-ink)' }}
                      >
                        {item.title}
                      </p>
                      <p
                        className="mt-1 text-xs"
                        style={{ color: 'var(--savo-ink-muted)' }}
                      >
                        {item.platformName} · {item.availableResolutions[0]} · {item.fps} fps
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </section>
  );
}
