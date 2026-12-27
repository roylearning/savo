import type { NavSection } from '../types/savo';

export interface RgbaColor {
  r: number;
  g: number;
  b: number;
  a: number;
}

export interface LiquidGlassTint {
  /** Top crystal wash of the liquid droplet body */
  top: RgbaColor;
  /** Bottom destination-tinted wash of the droplet body */
  bottom: RgbaColor;
  /** Meniscus perimeter border color */
  rim: RgbaColor;
  /** Crisp inner top specular highlight */
  highlight: RgbaColor;
  /** Soft colored elevation shadow beneath the droplet */
  shadow: RgbaColor;
  /** Neutral ambient shadow for depth grounding */
  ambient: RgbaColor;
  /** Primary icon/text accent matching the active destination */
  accent: RgbaColor;
  /** Warm edge hint for restrained chromatic dispersion during flight */
  dispersionWarm: RgbaColor;
  /** Cool edge hint for restrained chromatic dispersion during flight */
  dispersionCool: RgbaColor;
}

/**
 * Restrained Apple-inspired optical accent hues per SAVO page section.
 * Light mode uses slightly deeper pigments for contrast on bright crystal glass;
 * Dark mode uses luminous pastel pigments for clarity on smoked obsidian glass.
 */
export const NAV_SECTION_ACCENTS: Record<
  NavSection,
  { light: string; dark: string }
> = {
  home: { light: '#0284c7', dark: '#38bdf8' },
  analyzer: { light: '#0d9488', dark: '#2dd4bf' },
  cutter: { light: '#7c3aed', dark: '#a78bfa' },
  history: { light: '#d97706', dark: '#fbbf24' },
  drive: { light: '#059669', dark: '#34d399' },
  settings: { light: '#4f46e5', dark: '#818cf8' },
};

/**
 * Shared restrained optical glass tints for internal segmented controls across SAVO
 * so no selector stays locked to cyan for every option.
 */
export const OPTION_TINT_PALETTES = {
  backdrop: {
    subtle: '#64748b',
    balanced: '#0284c7',
    deep: '#4f46e5',
  },
  mode: {
    video: '#0284c7',
    audio: '#7c3aed',
  },
  resolution: {
    '4K': '#d97706',
    '1440p': '#7c3aed',
    '1080p': '#0284c7',
    '720p': '#059669',
    '480p': '#64748b',
  },
  videoFormat: {
    MP4: '#0284c7',
    MKV: '#4f46e5',
    WebM: '#0d9488',
  },
  audioFormat: {
    FLAC: '#7c3aed',
    WAV: '#0d9488',
    M4A: '#0284c7',
    MP3: '#d97706',
  },
  streams: ['#0284c7', '#0d9488', '#d97706', '#7c3aed'] as const,
} as const;

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

function clampByte(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)));
}

export function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const cleaned = hex.trim().replace(/^#/, '');
  const expanded =
    cleaned.length === 3
      ? cleaned
          .split('')
          .map((ch) => ch + ch)
          .join('')
      : cleaned;

  if (!/^[0-9a-fA-F]{6}$/.test(expanded)) {
    return { r: 2, g: 132, b: 199 };
  }

  return {
    r: parseInt(expanded.slice(0, 2), 16),
    g: parseInt(expanded.slice(2, 4), 16),
    b: parseInt(expanded.slice(4, 6), 16),
  };
}

export function mixRgb(
  a: { r: number; g: number; b: number },
  b: { r: number; g: number; b: number },
  t: number,
  alpha = 1,
): RgbaColor {
  const k = clamp01(t);
  return {
    r: a.r + (b.r - a.r) * k,
    g: a.g + (b.g - a.g) * k,
    b: a.b + (b.b - a.b) * k,
    a: clamp01(alpha),
  };
}

export function lerpRgba(a: RgbaColor, b: RgbaColor, t: number): RgbaColor {
  const k = clamp01(t);
  return {
    r: a.r + (b.r - a.r) * k,
    g: a.g + (b.g - a.g) * k,
    b: a.b + (b.b - a.b) * k,
    a: a.a + (b.a - a.a) * k,
  };
}

export function lerpLiquidTint(
  from: LiquidGlassTint,
  to: LiquidGlassTint,
  t: number,
): LiquidGlassTint {
  const k = clamp01(t);
  return {
    top: lerpRgba(from.top, to.top, k),
    bottom: lerpRgba(from.bottom, to.bottom, k),
    rim: lerpRgba(from.rim, to.rim, k),
    highlight: lerpRgba(from.highlight, to.highlight, k),
    shadow: lerpRgba(from.shadow, to.shadow, k),
    ambient: lerpRgba(from.ambient, to.ambient, k),
    accent: lerpRgba(from.accent, to.accent, k),
    dispersionWarm: lerpRgba(from.dispersionWarm, to.dispersionWarm, k),
    dispersionCool: lerpRgba(from.dispersionCool, to.dispersionCool, k),
  };
}

export function rgbaToCss(color: RgbaColor): string {
  const a = clamp01(color.a);
  return `rgba(${clampByte(color.r)}, ${clampByte(color.g)}, ${clampByte(color.b)}, ${a.toFixed(3)})`;
}

/**
 * Generates an optical, restrained Liquid Glass tint token set from a single accent hex.
 * Keeps highlights luminous and crystalline while giving each destination an unmistakable
 * tinted wash, meniscus rim, inner highlight, outer glow, and specular reflection.
 */
export function resolveLiquidTint(
  accentHex: string,
  theme: 'light' | 'dark',
): LiquidGlassTint {
  const base = hexToRgb(accentHex);
  const white = { r: 255, g: 255, b: 255 };
  const deepSlate = { r: 12, g: 20, b: 34 };
  const warmPrism = { r: 251, g: 146, b: 170 };
  const coolPrism = { r: 103, g: 232, b: 249 };

  if (theme === 'light') {
    return {
      top: mixRgb(white, base, 0.1, 0.86),
      bottom: mixRgb(white, base, 0.28, 0.84),
      rim: mixRgb(base, white, 0.08, 0.56),
      highlight: mixRgb(white, base, 0.06, 0.94),
      shadow: { r: base.r, g: base.g, b: base.b, a: 0.26 },
      ambient: { r: 15, g: 23, b: 42, a: 0.08 },
      accent: mixRgb(base, deepSlate, 0.08, 1),
      dispersionWarm: mixRgb(warmPrism, base, 0.25, 0.22),
      dispersionCool: mixRgb(coolPrism, base, 0.32, 0.24),
    };
  }

  return {
    top: mixRgb(base, white, 0.44, 0.84),
    bottom: mixRgb(deepSlate, base, 0.46, 0.86),
    rim: mixRgb(base, white, 0.28, 0.62),
    highlight: mixRgb(white, base, 0.18, 0.68),
    shadow: { r: base.r, g: base.g, b: base.b, a: 0.36 },
    ambient: { r: 0, g: 0, b: 0, a: 0.48 },
    accent: mixRgb(base, white, 0.22, 1),
    dispersionWarm: mixRgb(warmPrism, base, 0.3, 0.24),
    dispersionCool: mixRgb(coolPrism, base, 0.3, 0.28),
  };
}

export function getNavSectionTint(
  section: NavSection,
  theme: 'light' | 'dark',
): LiquidGlassTint {
  const palette = NAV_SECTION_ACCENTS[section];
  return resolveLiquidTint(theme === 'dark' ? palette.dark : palette.light, theme);
}

/**
 * Returns 3 horizontal gradient stops oriented along the direction of liquid travel
 * so the destination colour visibly pours into the leading bulb while the origin colour
 * drains out of the trailing tail.
 */
export function buildPouringGradientStops(
  fromTint: LiquidGlassTint,
  toTint: LiquidGlassTint,
  progress: number,
  movingRight: boolean,
): { start: RgbaColor; mid: RgbaColor; end: RgbaColor } {
  const k = clamp01(progress);
  const tailMix = lerpLiquidTint(fromTint, toTint, Math.max(0, k * 0.85));
  const midMix = lerpLiquidTint(fromTint, toTint, Math.min(1, k * 1.15));
  const headMix = lerpLiquidTint(fromTint, toTint, Math.min(1, 0.35 + k * 0.65));

  if (movingRight) {
    return {
      start: tailMix.bottom,
      mid: lerpRgba(midMix.top, midMix.bottom, 0.48),
      end: lerpRgba(headMix.bottom, headMix.top, 0.26),
    };
  }
  return {
    start: lerpRgba(headMix.bottom, headMix.top, 0.26),
    mid: lerpRgba(midMix.top, midMix.bottom, 0.48),
    end: tailMix.bottom,
  };
}

/**
 * Produces a smooth CSS linear-gradient string for the resting Liquid Glass capsule
 * so the handoff from the moving SVG metaball is seamlessly matched in tint, border,
 * inner highlight, outer glow, and glass reflection.
 */
export function buildRestingPillStyle(
  tint: LiquidGlassTint,
  theme: 'light' | 'dark',
): {
  background: string;
  borderColor: string;
  boxShadow: string;
} {
  if (theme === 'light') {
    const mid = lerpRgba(tint.top, tint.bottom, 0.56);
    const softBottom = lerpRgba(tint.bottom, tint.top, 0.22);
    return {
      background: `linear-gradient(165deg, ${rgbaToCss({ ...tint.top, a: 0.92 })} 0%, ${rgbaToCss({ ...mid, a: 0.72 })} 54%, ${rgbaToCss({ ...softBottom, a: 0.88 })} 100%)`,
      borderColor: rgbaToCss({ ...tint.rim, a: 0.56 }),
      boxShadow: `inset 0 1.5px 1px ${rgbaToCss({ ...tint.highlight, a: 0.92 })}, inset 0 -1.5px 2px ${rgbaToCss({ ...tint.accent, a: 0.2 })}, 0 6px 18px -6px ${rgbaToCss({ ...tint.accent, a: 0.32 })}, 0 2px 6px -1px rgba(15, 23, 42, 0.08)`,
    };
  }

  return {
    background: `linear-gradient(165deg, rgba(255, 255, 255, 0.22) 0%, ${rgbaToCss({ ...tint.accent, a: 0.26 })} 52%, ${rgbaToCss({ ...tint.bottom, a: 0.46 })} 100%)`,
    borderColor: rgbaToCss({ ...tint.rim, a: 0.66 }),
    boxShadow: `inset 0 1px 0 ${rgbaToCss({ ...tint.highlight, a: 0.68 })}, inset 0 -1.5px 2px ${rgbaToCss({ ...tint.accent, a: 0.36 })}, 0 8px 22px -6px rgba(0, 0, 0, 0.6), 0 0 20px -5px ${rgbaToCss({ ...tint.accent, a: 0.44 })}`,
  };
}

/**
 * Responsive ease-out curve so the destination colour begins pouring visibly
 * from the very first moments of movement instead of lagging behind until arrival.
 */
export function easeLiquidColor(progress: number): number {
  const t = clamp01(progress);
  return 1 - Math.pow(1 - t, 2.2);
}
