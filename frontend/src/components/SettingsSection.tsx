import { motion } from 'motion/react';
import type {
  AudioFormat,
  SavoSettings,
  VideoFormat,
  VideoResolution,
} from '../types/savo';
import type { ResolvedTheme } from '../utils/theme';
import { ThemeSwitcher } from './ThemeSwitcher';
import { LiquidSegmentedControl } from './LiquidSegmentedControl';
const BACKDROP_OPTIONS: Array<{
  value: SavoSettings['backdropDimness'];
  label: string;
}> = [
  { value: 'subtle', label: 'Subtle' },
  { value: 'balanced', label: 'Balanced' },
  { value: 'deep', label: 'Deep' },
];

const RESOLUTION_OPTIONS: Array<{
  value: VideoResolution;
  label: string;
  mono: boolean;
}> = [
  { value: '4K', label: '4K', mono: true },
  { value: '1440p', label: '1440p', mono: true },
  { value: '1080p', label: '1080p', mono: true },
  { value: '720p', label: '720p', mono: true },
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

interface SettingsSectionProps {
  settings: SavoSettings;
  resolvedTheme: ResolvedTheme;
  systemReduceMotion: boolean;
  effectiveReduceMotion: boolean;
  onUpdate: (patch: Partial<SavoSettings>) => void;
  onClearHistory: () => void;
  historyCount: number;
}

const BACKDROP_LABELS: Record<SavoSettings['backdropDimness'], string> = {
  subtle: 'Subtle · Light blur',
  balanced: 'Balanced · Frosted',
  deep: 'Deep · Rich glass',
};

function GlassSwitch({
  checked,
  label,
  onToggle,
  reduceMotion,
}: {
  checked: boolean;
  label: string;
  onToggle: () => void;
  reduceMotion: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={onToggle}
      className="savo-glass-switch relative flex h-7 w-12 shrink-0 items-center rounded-full px-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--savo-accent)]"
    >
      <motion.span
        layout
        transition={
          reduceMotion
            ? { duration: 0 }
            : { type: 'spring', stiffness: 520, damping: 34 }
        }
        className={`savo-glass-switch-knob h-5 w-5 rounded-full ${
          checked ? 'ml-auto' : 'mr-auto'
        }`}
      />
    </button>
  );
}

export function SettingsSection({
  settings,
  resolvedTheme,
  systemReduceMotion,
  effectiveReduceMotion,
  onUpdate,
  onClearHistory,
  historyCount,
}: SettingsSectionProps) {
  return (
    <section
      aria-label="Settings"
      className="mx-auto w-full max-w-[1440px] px-4 pb-12 pt-6 sm:px-8 lg:px-12"
    >
      <motion.div
        initial={effectiveReduceMotion ? { opacity: 0 } : { opacity: 0, y: 12 }}
        animate={effectiveReduceMotion ? { opacity: 1 } : { opacity: 1, y: 0 }}
        transition={{ duration: effectiveReduceMotion ? 0.1 : 0.35, ease: [0.22, 1, 0.36, 1] }}
        className="mb-6"
      >
        <h1
          className="font-display text-2xl font-semibold tracking-tight sm:text-3xl"
          style={{ color: 'var(--savo-ink)' }}
        >
          Settings
        </h1>
        <p className="mt-1 text-xs sm:text-sm" style={{ color: 'var(--savo-ink-muted)' }}>
          Appearance and defaults
        </p>
      </motion.div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Appearance & Motion */}
        <div className="savo-glass savo-lg-track flex flex-col justify-between gap-6 rounded-[28px] p-6">
          <div className="space-y-6">
            <div>
              <div className="flex items-baseline justify-between gap-2">
                <h2
                  className="font-display text-lg font-semibold"
                  style={{ color: 'var(--savo-ink)' }}
                >
                  Appearance
                </h2>
                <span className="text-xs font-medium" style={{ color: 'var(--savo-accent)' }}>
                  {settings.themePreference === 'default'
                    ? `System (${resolvedTheme})`
                    : settings.themePreference === 'light'
                      ? 'Light'
                      : 'Dark'}
                </span>
              </div>
              <div className="mt-3">
                <ThemeSwitcher
                  value={settings.themePreference}
                  onChange={(next) => onUpdate({ themePreference: next })}
                  variant="segmented"
                  reduceMotion={effectiveReduceMotion}
                />
              </div>
            </div>

            <div>
              <div className="mb-2.5 flex items-baseline justify-between gap-2">
                <span
                  className="text-xs font-medium"
                  style={{ color: 'var(--savo-ink-muted)' }}
                >
                  Backdrop Intensity
                </span>
                <span className="text-xs font-medium" style={{ color: 'var(--savo-accent)' }}>
                  {BACKDROP_LABELS[settings.backdropDimness]}
                </span>
              </div>
              <LiquidSegmentedControl
                layoutId="settings-backdrop"
                options={BACKDROP_OPTIONS}
                value={settings.backdropDimness}
                onChange={(next) => onUpdate({ backdropDimness: next })}
                ariaLabel="Backdrop intensity"
                role="radiogroup"
                fullWidth
                reduceMotion={effectiveReduceMotion}
              />
            </div>

            <div>
              <div
                className="flex items-center justify-between gap-4 py-3.5"
                style={{ borderTop: '1px solid var(--savo-divider)' }}
              >
                <div>
                  <p className="text-sm font-medium" style={{ color: 'var(--savo-ink)' }}>
                    3D Optical Prism
                  </p>
                  <p className="text-xs" style={{ color: 'var(--savo-ink-muted)' }}>
                    {settings.enable3DPrism ? 'On · Desktop hero' : 'Off'}
                  </p>
                </div>
                <GlassSwitch
                  checked={settings.enable3DPrism}
                  label="Toggle 3D optical prism"
                  onToggle={() => onUpdate({ enable3DPrism: !settings.enable3DPrism })}
                  reduceMotion={effectiveReduceMotion}
                />
              </div>

              <div
                className="flex items-center justify-between gap-4 py-3.5"
                style={{ borderTop: '1px solid var(--savo-divider)' }}
              >
                <div>
                  <p className="text-sm font-medium" style={{ color: 'var(--savo-ink)' }}>
                    Reduce Motion
                  </p>
                  <p className="text-xs" style={{ color: 'var(--savo-ink-muted)' }}>
                    {settings.reduceMotion
                      ? 'On'
                      : systemReduceMotion
                        ? 'Active via system'
                        : 'Off'}
                  </p>
                </div>
                <GlassSwitch
                  checked={settings.reduceMotion}
                  label="Toggle reduce motion"
                  onToggle={() => onUpdate({ reduceMotion: !settings.reduceMotion })}
                  reduceMotion={effectiveReduceMotion}
                />
              </div>
            </div>
          </div>
        </div>

        {/* Capture Defaults */}
        <div className="savo-glass savo-lg-track flex flex-col justify-between gap-6 rounded-[28px] p-6">
          <div className="space-y-5">
            <h2
              className="font-display text-lg font-semibold"
              style={{ color: 'var(--savo-ink)' }}
            >
              Defaults
            </h2>

            <div>
              <span
                className="mb-2 block text-xs font-medium"
                style={{ color: 'var(--savo-ink-muted)' }}
              >
                Resolution
              </span>
              <LiquidSegmentedControl
                layoutId="settings-resolution"
                options={RESOLUTION_OPTIONS}
                value={settings.defaultResolution}
                onChange={(next) => onUpdate({ defaultResolution: next })}
                ariaLabel="Default resolution"
                role="radiogroup"
                accentSelected
                reduceMotion={effectiveReduceMotion}
              />
            </div>

            <div>
              <span
                className="mb-2 block text-xs font-medium"
                style={{ color: 'var(--savo-ink-muted)' }}
              >
                Video Format
              </span>
              <LiquidSegmentedControl
                layoutId="settings-video-format"
                options={VIDEO_FORMAT_OPTIONS}
                value={settings.defaultVideoFormat}
                onChange={(next) => onUpdate({ defaultVideoFormat: next })}
                ariaLabel="Default video format"
                role="radiogroup"
                accentSelected
                reduceMotion={effectiveReduceMotion}
              />
            </div>

            <div>
              <span
                className="mb-2 block text-xs font-medium"
                style={{ color: 'var(--savo-ink-muted)' }}
              >
                Audio Format
              </span>
              <LiquidSegmentedControl
                layoutId="settings-audio-format"
                options={AUDIO_FORMAT_OPTIONS}
                value={settings.defaultAudioFormat}
                onChange={(next) => onUpdate({ defaultAudioFormat: next })}
                ariaLabel="Default audio format"
                role="radiogroup"
                accentSelected
                reduceMotion={effectiveReduceMotion}
              />
            </div>

            <div>
              <label
                htmlFor="download-dir"
                className="mb-2 block text-xs font-medium"
                style={{ color: 'var(--savo-ink-muted)' }}
              >
                Output Path
              </label>
              <input
                id="download-dir"
                type="text"
                value={settings.downloadDirectory}
                onChange={(e) => onUpdate({ downloadDirectory: e.target.value })}
                className="savo-glass-well w-full rounded-2xl px-4 py-2.5 font-mono text-xs focus:outline-none"
                style={{ color: 'var(--savo-ink)' }}
              />
            </div>
          </div>

          <div
            className="flex flex-col gap-3 pt-4 sm:flex-row sm:items-center sm:justify-between"
            style={{ borderTop: '1px solid var(--savo-divider)' }}
          >
            <p className="text-xs tabular-nums" style={{ color: 'var(--savo-ink-muted)' }}>
              {historyCount} saved items
            </p>
            <button
              type="button"
              onClick={onClearHistory}
              disabled={historyCount === 0}
              className="savo-btn-glass min-h-[40px] rounded-2xl px-4 text-xs font-semibold text-rose-600 dark:text-rose-400 disabled:cursor-not-allowed disabled:opacity-45"
            >
              Clear History
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
