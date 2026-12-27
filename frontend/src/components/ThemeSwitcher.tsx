import { AnimatePresence, motion } from 'motion/react';
import { Monitor, Moon, Sun } from 'lucide-react';
import type { ThemePreference } from '../types/savo';
import { cycleThemePreference } from '../utils/theme';

interface ThemeSwitcherProps {
  value: ThemePreference;
  onChange: (next: ThemePreference) => void;
  variant?: 'compact' | 'segmented';
  reduceMotion?: boolean;
}

const ICONS: Record<ThemePreference, typeof Sun> = {
  light: Sun,
  dark: Moon,
  default: Monitor,
};

const LABELS: Record<ThemePreference, string> = {
  light: 'Light',
  dark: 'Dark',
  default: 'Default',
};

export function ThemeSwitcher({
  value,
  onChange,
  reduceMotion = false,
}: ThemeSwitcherProps) {
  const ActiveIcon = ICONS[value];
  const currentLabel = LABELS[value];
  const next = cycleThemePreference(value);
  const nextLabel = LABELS[next];

  return (
    <motion.button
      type="button"
      onClick={() => onChange(next)}
      aria-label={`Theme: ${currentLabel}. Click to switch to ${nextLabel}`}
      title={`${currentLabel} — switch to ${nextLabel}`}
      data-theme-button={value}
      whileHover={reduceMotion ? undefined : { y: -1, scale: 1.05 }}
      whileTap={reduceMotion ? undefined : { scale: 0.92 }}
      transition={
        reduceMotion
          ? { duration: 0 }
          : { type: 'spring', stiffness: 460, damping: 28 }
      }
      className="savo-icon-glass savo-lg-track inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--savo-accent)]"
    >
      <AnimatePresence mode="wait" initial={false}>
        <motion.span
          key={value}
          initial={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.68, rotate: -24 }}
          animate={reduceMotion ? { opacity: 1 } : { opacity: 1, scale: 1, rotate: 0 }}
          exit={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.68, rotate: 24 }}
          transition={{ duration: reduceMotion ? 0.06 : 0.18, ease: [0.22, 1, 0.36, 1] }}
          className="inline-flex items-center justify-center"
        >
          <ActiveIcon className="h-[18px] w-[18px]" strokeWidth={2} aria-hidden="true" />
        </motion.span>
      </AnimatePresence>
    </motion.button>
  );
}
