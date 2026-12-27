import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { motion } from 'motion/react';

export interface LiquidOption<T extends string> {
  value: T;
  label: string;
  icon?: ReactNode;
  mono?: boolean;
  /** Retained as optional for backward compatibility; all controls now share the unified blue/cyan glass pill. */
  tint?: string;
}

interface LiquidSegmentedControlProps<T extends string> {
  layoutId: string;
  options: Array<LiquidOption<T>>;
  value: T;
  onChange: (next: T) => void;
  ariaLabel: string;
  role?: 'tablist' | 'radiogroup';
  reduceMotion?: boolean;
  fullWidth?: boolean;
  wrap?: boolean;
  compact?: boolean;
  accentSelected?: boolean;
  size?: 'sm' | 'md';
  variant?: 'liquid' | 'classic';
  className?: string;
}

/**
 * Pure helper computing the next focused/selected index for roving keyboard
 * navigation inside segmented controls and tablists.
 */
export function getNextOptionIndex(
  currentIndex: number,
  key: string,
  total: number,
): number | null {
  if (total <= 0) return null;
  switch (key) {
    case 'ArrowRight':
    case 'ArrowDown':
      return (currentIndex + 1) % total;
    case 'ArrowLeft':
    case 'ArrowUp':
      return (currentIndex - 1 + total) % total;
    case 'Home':
      return 0;
    case 'End':
      return total - 1;
    default:
      return null;
  }
}

export const LIQUID_CONTENT_TRANSITION = {
  duration: 0.22,
  ease: [0.22, 1, 0.36, 1] as const,
};

const GLASS_PILL_SPRING = {
  type: 'spring' as const,
  stiffness: 420,
  damping: 32,
  mass: 0.72,
};

/**
 * Unified Liquid Glass segmented control used throughout SAVO.
 * Renders one rounded frosted container and a single shared blue/cyan glass pill
 * that glides smoothly to whichever option is selected.
 */
export function LiquidSegmentedControl<T extends string>({
  layoutId,
  options,
  value,
  onChange,
  ariaLabel,
  role = 'tablist',
  reduceMotion = false,
  fullWidth = false,
  wrap = false,
  compact = false,
  accentSelected = false,
  size = 'md',
  className = '',
}: LiquidSegmentedControlProps<T>) {
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const itemRole = role === 'tablist' ? 'tab' : 'radio';

  const handleKeyDown = (e: KeyboardEvent<HTMLButtonElement>, idx: number) => {
    const nextIdx = getNextOptionIndex(idx, e.key, options.length);
    if (nextIdx === null) return;
    e.preventDefault();
    const nextOption = options[nextIdx];
    onChange(nextOption.value);
    buttonRefs.current[nextIdx]?.focus();
  };

  const trackPadding = compact ? 'p-[3px]' : 'p-1';
  const itemMinHeight =
    size === 'sm' ? 'min-h-[34px]' : compact ? 'min-h-[36px]' : 'min-h-[38px]';
  const itemPadding = size === 'sm' ? 'px-2.5' : compact ? 'px-3' : 'px-4';

  return (
    <div
      role={role}
      aria-label={ariaLabel}
      className={`savo-lg-track-shell relative ${
        wrap
          ? 'inline-flex max-w-full flex-wrap rounded-[18px]'
          : fullWidth
            ? 'flex w-full flex-nowrap rounded-full'
            : 'inline-flex max-w-full flex-nowrap overflow-x-auto rounded-full [scrollbar-width:none] [&::-webkit-scrollbar]:hidden'
      } ${className}`}
    >
      <div
        className={`relative items-center gap-0.5 ${trackPadding} ${
          fullWidth ? 'flex w-full' : 'inline-flex'
        }`}
      >
        {options.map((opt, idx) => {
          const isSelected = opt.value === value;
          return (
            <button
              key={opt.value}
              ref={(el) => {
                buttonRefs.current[idx] = el;
              }}
              type="button"
              role={itemRole}
              aria-selected={role === 'tablist' ? isSelected : undefined}
              aria-checked={role === 'radiogroup' ? isSelected : undefined}
              tabIndex={isSelected ? 0 : -1}
              onClick={() => onChange(opt.value)}
              onKeyDown={(e) => handleKeyDown(e, idx)}
              className={`savo-lg-option relative z-10 inline-flex shrink-0 cursor-pointer select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-full text-xs font-semibold transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--savo-accent)] focus-visible:ring-offset-0 ${
                itemMinHeight
              } ${itemPadding} ${fullWidth ? 'flex-1' : ''} ${
                opt.mono ? 'font-mono tabular-nums' : ''
              } ${
                isSelected
                  ? accentSelected
                    ? 'text-[var(--savo-accent)]'
                    : 'text-[var(--savo-ink)]'
                  : 'text-[var(--savo-ink-muted)] hover:text-[var(--savo-ink)]'
              }`}
            >
              {isSelected && (
                <motion.span
                  layoutId={layoutId}
                  aria-hidden="true"
                  transition={reduceMotion ? { duration: 0 } : GLASS_PILL_SPRING}
                  className="savo-lg-pill pointer-events-none absolute inset-0 rounded-full"
                />
              )}
              <span className="relative z-10 inline-flex items-center justify-center gap-1.5">
                {opt.icon && <span className="shrink-0">{opt.icon}</span>}
                <span>{opt.label}</span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
