import { motion } from 'motion/react';
import { ArrowUpRight, Scissors } from 'lucide-react';
import type { VideoMetadata } from '../types/savo';
import { formatDuration } from '../utils/mediaParser';
import { MOCK_VIDEO_CATALOG } from '../data/mockCatalog';
import {
  LIQUID_CONTENT_TRANSITION,
  LiquidSegmentedControl,
} from './LiquidSegmentedControl';
interface AnalyzerSectionProps {
  activeVideo: VideoMetadata | null;
  reduceMotion?: boolean;
  onSelectVideo: (video: VideoMetadata) => void;
  onSendToCutter: () => void;
  onSendToHome: () => void;
}

const STREAM_OPTIONS = MOCK_VIDEO_CATALOG.map((item) => ({
  value: item.id,
  label: `${item.platformName} · ${item.title.split('—')[0].trim()}`,
}));

export function AnalyzerSection({
  activeVideo,
  reduceMotion = false,
  onSelectVideo,
  onSendToCutter,
  onSendToHome,
}: AnalyzerSectionProps) {
  const video = activeVideo ?? MOCK_VIDEO_CATALOG[0];
  const maxBitrate = Math.max(...video.bitrateCurve.map((p) => p.bitrateMbps), 1);

  return (
    <section
      aria-label="Stream Analyzer"
      className="mx-auto w-full max-w-[1440px] px-4 pb-12 pt-6 sm:px-8 lg:px-12"
    >
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
        className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between"
      >
        <div>
          <h1
            className="font-display text-2xl font-semibold tracking-tight sm:text-3xl"
            style={{ color: 'var(--savo-ink)' }}
          >
            Analyzer
          </h1>
          <p className="mt-1 text-sm" style={{ color: 'var(--savo-ink-muted)' }}>
            Bitrate profile and container specs
          </p>
        </div>

        <div className="flex flex-wrap gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onSendToCutter}
            className="savo-btn-glass inline-flex min-h-[42px] items-center gap-2 rounded-2xl px-4 text-sm font-medium whitespace-nowrap"
          >
            <Scissors className="h-4 w-4" />
            <span>Open Cutter</span>
          </button>
          <button
            type="button"
            onClick={onSendToHome}
            className="savo-btn-primary inline-flex min-h-[42px] items-center gap-2 rounded-2xl px-5 text-sm font-semibold whitespace-nowrap"
          >
            <span>Download</span>
            <ArrowUpRight className="h-4 w-4" />
          </button>
        </div>
      </motion.div>

      <div className="mb-6">
        <LiquidSegmentedControl
          layoutId="analyzer-stream"
          options={STREAM_OPTIONS}
          value={video.id}
          onChange={(id) => {
            const found = MOCK_VIDEO_CATALOG.find((item) => item.id === id);
            if (found) onSelectVideo(found);
          }}
          ariaLabel="Sample streams"
          role="tablist"
          accentSelected
          reduceMotion={reduceMotion}
        />
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="savo-glass savo-lg-track flex flex-col justify-between rounded-[28px] p-6 lg:col-span-8">
          <div className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between">
            <div>
              <h2
                className="font-display text-lg font-semibold"
                style={{ color: 'var(--savo-ink)' }}
              >
                Bitrate Profile
              </h2>
              <p className="text-xs tabular-nums" style={{ color: 'var(--savo-ink-muted)' }}>
                Avg {video.avgBitrateMbps.toFixed(1)} Mbps · Peak {video.peakBitrateMbps.toFixed(1)} Mbps
              </p>
            </div>
            <span
              className="font-mono text-xs tabular-nums"
              style={{ color: 'var(--savo-ink-secondary)' }}
            >
              {formatDuration(video.durationSec)}
            </span>
          </div>

          <div
            className="mt-8 flex h-56 items-end gap-2.5 sm:gap-4"
            role="img"
            aria-label={`Bitrate distribution averaging ${video.avgBitrateMbps} megabits per second`}
          >
            {video.bitrateCurve.map((point) => {
              const heightPct = Math.max(
                14,
                Math.round((point.bitrateMbps / maxBitrate) * 100),
              );
              const isPeak = point.bitrateMbps === video.peakBitrateMbps;
              return (
                <div
                  key={point.label}
                  className="flex h-full flex-1 flex-col items-center justify-end gap-2"
                >
                  <span
                    className="font-mono text-[11px] tabular-nums"
                    style={{ color: 'var(--savo-ink-muted)' }}
                  >
                    {point.bitrateMbps.toFixed(0)}
                  </span>
                  <div
                    className="savo-glass-well relative flex w-full flex-1 items-end overflow-hidden rounded-t-xl"
                  >
                    <div
                      className="savo-glass-bar w-full rounded-t-xl transition-all duration-500"
                      style={{
                        height: `${heightPct}%`,
                        background: isPeak
                          ? 'var(--savo-btn-primary-bg)'
                          : 'linear-gradient(180deg, var(--savo-accent-soft) 0%, rgba(14, 165, 233, 0.06) 100%)',
                        borderTop: '1px solid var(--savo-accent-border)',
                      }}
                    />
                  </div>
                  <span
                    className="font-mono text-[11px] tabular-nums"
                    style={{ color: 'var(--savo-ink-muted)' }}
                  >
                    {point.label}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        <div className="savo-glass savo-lg-track rounded-[28px] p-6 lg:col-span-4">
          <h2
            className="font-display text-lg font-semibold"
            style={{ color: 'var(--savo-ink)' }}
          >
            Stream Specs
          </h2>
          <motion.div
            key={video.id}
            initial={reduceMotion ? { opacity: 0.9 } : { opacity: 0.45, y: 5 }}
            animate={{ opacity: 1, y: 0 }}
            transition={reduceMotion ? { duration: 0.01 } : LIQUID_CONTENT_TRANSITION}
          >
            <p className="mt-1 line-clamp-1 text-xs" style={{ color: 'var(--savo-ink-muted)' }}>
              {video.title}
            </p>

            <dl className="mt-5 text-sm">
              {[
                { label: 'Codec', value: video.codec },
                { label: 'Color', value: video.colorSpace },
                { label: 'Frame Rate', value: `${video.fps} fps` },
                { label: 'Aspect', value: video.aspectRatio },
                { label: 'Audio', value: video.audioCodec },
                { label: 'Channels', value: video.audioChannels },
                { label: 'Max Res', value: video.availableResolutions[0] },
                { label: 'Subtitles', value: video.subtitles.join(', ') },
              ].map((row, idx) => (
                <div
                  key={row.label}
                  className="flex items-center justify-between gap-4 py-3"
                  style={idx > 0 ? { borderTop: '1px solid var(--savo-divider)' } : undefined}
                >
                  <dt style={{ color: 'var(--savo-ink-muted)' }}>{row.label}</dt>
                  <dd
                    className="text-right font-mono text-xs font-medium tabular-nums"
                    style={{ color: 'var(--savo-ink)' }}
                  >
                    {row.value}
                  </dd>
                </div>
              ))}
            </dl>
          </motion.div>
        </div>
      </div>
    </section>
  );
}
