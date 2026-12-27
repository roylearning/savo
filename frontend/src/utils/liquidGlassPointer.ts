import { useEffect } from 'react';

const TRACK_SELECTOR =
  '.savo-lg-track, .savo-glass-hover, .savo-btn-glass, .savo-btn-primary, .savo-icon-glass, .savo-dock-item, .savo-dock-item-active, .savo-glass-input';

/**
 * Pure helper computing clamped percentage coordinates inside an element rect.
 */
export function computeGlassLightCoords(
  clientX: number,
  clientY: number,
  rect: { left: number; top: number; width: number; height: number },
): { xPct: number; yPct: number } {
  const width = Math.max(rect.width, 1);
  const height = Math.max(rect.height, 1);
  const xPct = Math.min(100, Math.max(0, ((clientX - rect.left) / width) * 100));
  const yPct = Math.min(100, Math.max(0, ((clientY - rect.top) / height) * 100));
  return { xPct, yPct };
}

/**
 * Lightweight passive pointer tracker that steers Liquid Glass specular light reflections
 * via CSS custom properties (`--lg-x`, `--lg-y`, `--lg-active`) without React re-renders.
 * Disabled automatically on touch devices or when Reduce Motion is enabled.
 */
export function useLiquidGlassPointer(enabled: boolean): void {
  useEffect(() => {
    if (!enabled || typeof window === 'undefined' || !window.matchMedia) return;
    const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)');
    if (!finePointer.matches) return;

    let activeEl: HTMLElement | null = null;
    let pendingEvent: PointerEvent | null = null;
    let rafId = 0;

    const clearActive = () => {
      if (activeEl) {
        activeEl.style.removeProperty('--lg-active');
        activeEl = null;
      }
    };

    const flush = () => {
      rafId = 0;
      const e = pendingEvent;
      pendingEvent = null;
      if (!e || e.pointerType === 'touch') return;

      const target = e.target instanceof Element ? e.target : null;
      const nextEl = target ? (target.closest(TRACK_SELECTOR) as HTMLElement | null) : null;

      if (nextEl !== activeEl) {
        clearActive();
        activeEl = nextEl;
      }

      if (!activeEl) return;

      const rect = activeEl.getBoundingClientRect();
      const { xPct, yPct } = computeGlassLightCoords(e.clientX, e.clientY, rect);
      activeEl.style.setProperty('--lg-x', `${xPct.toFixed(1)}%`);
      activeEl.style.setProperty('--lg-y', `${yPct.toFixed(1)}%`);
      activeEl.style.setProperty('--lg-active', '1');
    };

    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      pendingEvent = e;
      if (!rafId) {
        rafId = window.requestAnimationFrame(flush);
      }
    };

    const onLeaveOrBlur = () => {
      pendingEvent = null;
      clearActive();
    };

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    document.addEventListener('mouseleave', onLeaveOrBlur);
    window.addEventListener('blur', onLeaveOrBlur);

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      clearActive();
      window.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('mouseleave', onLeaveOrBlur);
      window.removeEventListener('blur', onLeaveOrBlur);
    };
  }, [enabled]);
}
