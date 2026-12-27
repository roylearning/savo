import type { NavSection } from '../types/savo';

export const VALID_SECTIONS: NavSection[] = [
  'home',
  'analyzer',
  'cutter',
  'history',
  'drive',
  'settings',
];

export type BackdropIntensity = 'subtle' | 'balanced' | 'deep';

export function parseSectionFromHash(hash: string): NavSection {
  const cleaned = hash.replace(/^#\/?/, '').trim().toLowerCase();
  if (cleaned === 'clip-cutter') return 'cutter';
  if (cleaned === 'google-drive') return 'drive';
  if ((VALID_SECTIONS as string[]).includes(cleaned)) {
    return cleaned as NavSection;
  }
  return 'home';
}

export function formatHashForSection(section: NavSection): string {
  return `#/${section}`;
}

export function normalizeBackdropIntensity(value: unknown): BackdropIntensity {
  if (value === 'subtle') return 'subtle';
  if (value === 'balanced') return 'balanced';
  if (value === 'deep' || value === 'cinema') return 'deep';
  return 'balanced';
}

export function computeDockScale(
  distancePx: number,
  maxDistance = 135,
  maxScale = 1.28,
): number {
  const abs = Math.abs(distancePx);
  if (abs >= maxDistance) return 1;
  const normalized = Math.cos((abs / maxDistance) * (Math.PI / 2));
  return Number((1 + (maxScale - 1) * Math.max(0, normalized)).toFixed(4));
}
