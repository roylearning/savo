import React, { useRef, useCallback, useEffect, useState } from 'react';

interface DualRangeSliderProps {
  min: number;
  max: number;
  startValue: number;
  endValue: number;
  onChangeStart: (value: number) => void;
  onChangeEnd: (value: number) => void;
  formatTimestamp?: (seconds: number) => string;
}

export const DualRangeSlider: React.FC<DualRangeSliderProps> = ({
  min,
  max,
  startValue,
  endValue,
  onChangeStart,
  onChangeEnd,
  formatTimestamp = (sec) => `${sec}s`
}) => {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [activeThumb, setActiveThumb] = useState<'start' | 'end' | null>(null);
  const [hoveredThumb, setHoveredThumb] = useState<'start' | 'end' | null>(null);

  const safeMax = Math.max(min + 1, max);
  const clampedStart = Math.max(min, Math.min(startValue, endValue - 1));
  const clampedEnd = Math.min(safeMax, Math.max(endValue, clampedStart + 1));

  const startPercent = Math.max(0, Math.min(100, ((clampedStart - min) / (safeMax - min)) * 100));
  const endPercent = Math.max(0, Math.min(100, ((clampedEnd - min) / (safeMax - min)) * 100));

  const getValueFromPointer = useCallback(
    (clientX: number) => {
      if (!trackRef.current) return min;
      const rect = trackRef.current.getBoundingClientRect();
      const relativeX = clientX - rect.left;
      const ratio = Math.max(0, Math.min(1, relativeX / rect.width));
      return Math.round(min + ratio * (safeMax - min));
    },
    [min, safeMax]
  );

  const handlePointerDown = (thumb: 'start' | 'end') => (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    setActiveThumb(thumb);
  };

  const handlePointerMove = useCallback(
    (e: PointerEvent) => {
      if (!activeThumb) return;
      const newVal = getValueFromPointer(e.clientX);
      if (activeThumb === 'start') {
        const bounded = Math.max(min, Math.min(newVal, clampedEnd - 1));
        onChangeStart(bounded);
      } else {
        const bounded = Math.min(safeMax, Math.max(newVal, clampedStart + 1));
        onChangeEnd(bounded);
      }
    },
    [activeThumb, clampedStart, clampedEnd, getValueFromPointer, min, safeMax, onChangeStart, onChangeEnd]
  );

  const handlePointerUp = useCallback(() => {
    setActiveThumb(null);
  }, []);

  useEffect(() => {
    if (activeThumb) {
      window.addEventListener('pointermove', handlePointerMove);
      window.addEventListener('pointerup', handlePointerUp);
      window.addEventListener('pointercancel', handlePointerUp);
      return () => {
        window.removeEventListener('pointermove', handlePointerMove);
        window.removeEventListener('pointerup', handlePointerUp);
        window.removeEventListener('pointercancel', handlePointerUp);
      };
    }
  }, [activeThumb, handlePointerMove, handlePointerUp]);

  // Direct track click: snaps the closest thumb to clicked position
  const handleTrackClick = (e: React.MouseEvent) => {
    if (!trackRef.current) return;
    const clickedVal = getValueFromPointer(e.clientX);
    const distToStart = Math.abs(clickedVal - clampedStart);
    const distToEnd = Math.abs(clickedVal - clampedEnd);

    if (distToStart < distToEnd) {
      const bounded = Math.max(min, Math.min(clickedVal, clampedEnd - 1));
      onChangeStart(bounded);
    } else {
      const bounded = Math.min(safeMax, Math.max(clickedVal, clampedStart + 1));
      onChangeEnd(bounded);
    }
  };

  return (
    <div className="w-full py-4 select-none touch-none">
      {/* Slider Track Container */}
      <div
        ref={trackRef}
        onClick={handleTrackClick}
        className="relative w-full h-4 flex items-center cursor-pointer group"
      >
        {/* Background Track Rail */}
        <div className="w-full h-2.5 rounded-full bg-studio-950 border border-studio-800 shadow-inner overflow-hidden" />

        {/* Selected Range Fill Highlight (Between Start and End) */}
        <div
          className="absolute h-2.5 rounded-full bg-gradient-to-r from-emerald-500 via-gold-400 to-gold-500 shadow-md shadow-gold-500/20"
          style={{
            left: `${startPercent}%`,
            width: `${Math.max(0, endPercent - startPercent)}%`
          }}
        />

        {/* Left Thumb Handle (Start Time) */}
        <div
          role="slider"
          aria-label="Start Time Handle"
          aria-valuenow={clampedStart}
          aria-valuemin={min}
          aria-valuemax={clampedEnd - 1}
          tabIndex={0}
          onPointerDown={handlePointerDown('start')}
          onMouseEnter={() => setHoveredThumb('start')}
          onMouseLeave={() => setHoveredThumb(null)}
          className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-6 h-6 rounded-full cursor-grab active:cursor-grabbing flex items-center justify-center transition-transform z-20 ${
            activeThumb === 'start' || hoveredThumb === 'start' ? 'scale-125 z-30' : 'scale-100'
          }`}
          style={{ left: `${startPercent}%` }}
        >
          {/* Outer glow ring */}
          <div className="w-6 h-6 rounded-full bg-emerald-400 shadow-lg shadow-emerald-500/50 border-2 border-charcoal-950 flex items-center justify-center">
            {/* Center grip pip */}
            <div className="w-2 h-2 rounded-full bg-charcoal-950" />
          </div>

          {/* Floating Tooltip Pill on Hover/Drag */}
          {(activeThumb === 'start' || hoveredThumb === 'start') && (
            <div className="absolute -top-9 px-2 py-0.5 rounded-md bg-emerald-950/95 border border-emerald-500/60 text-emerald-300 font-mono text-[10px] font-bold shadow-xl pointer-events-none whitespace-nowrap animate-fade-in">
              Start: {formatTimestamp(clampedStart)}
            </div>
          )}
        </div>

        {/* Right Thumb Handle (End Time) */}
        <div
          role="slider"
          aria-label="End Time Handle"
          aria-valuenow={clampedEnd}
          aria-valuemin={clampedStart + 1}
          aria-valuemax={safeMax}
          tabIndex={0}
          onPointerDown={handlePointerDown('end')}
          onMouseEnter={() => setHoveredThumb('end')}
          onMouseLeave={() => setHoveredThumb(null)}
          className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-6 h-6 rounded-full cursor-grab active:cursor-grabbing flex items-center justify-center transition-transform z-20 ${
            activeThumb === 'end' || hoveredThumb === 'end' ? 'scale-125 z-30' : 'scale-100'
          }`}
          style={{ left: `${endPercent}%` }}
        >
          {/* Outer glow ring */}
          <div className="w-6 h-6 rounded-full bg-gold-400 shadow-lg shadow-gold-500/50 border-2 border-charcoal-950 flex items-center justify-center">
            {/* Center grip pip */}
            <div className="w-2 h-2 rounded-full bg-charcoal-950" />
          </div>

          {/* Floating Tooltip Pill on Hover/Drag */}
          {(activeThumb === 'end' || hoveredThumb === 'end') && (
            <div className="absolute -top-9 px-2 py-0.5 rounded-md bg-gold-950/95 border border-gold-500/60 text-gold-300 font-mono text-[10px] font-bold shadow-xl pointer-events-none whitespace-nowrap animate-fade-in">
              End: {formatTimestamp(clampedEnd)}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
