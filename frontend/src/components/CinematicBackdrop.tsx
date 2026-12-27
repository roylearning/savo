import { useEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import type { ResolvedTheme } from '../utils/theme';

interface CinematicBackdropProps {
  imageUrl: string;
  dimness: 'subtle' | 'balanced' | 'deep';
  reduceMotion: boolean;
  theme: ResolvedTheme;
  accentColor?: string;
}

const DARK_SCRIM: Record<CinematicBackdropProps['dimness'], string> = {
  subtle: 'from-[#070a10]/82 via-[#070a10]/42 to-[#070a10]/24',
  balanced: 'from-[#070a10]/93 via-[#070a10]/62 to-[#070a10]/44',
  deep: 'from-[#070a10]/97 via-[#070a10]/78 to-[#070a10]/62',
};

const LIGHT_SCRIM: Record<CinematicBackdropProps['dimness'], string> = {
  subtle: 'from-[#eef2f6]/84 via-[#f4f7fa]/60 to-[#eef2f6]/46',
  balanced: 'from-[#eef2f6]/94 via-[#f4f7fa]/78 to-[#eef2f6]/68',
  deep: 'from-[#eef2f6]/97 via-[#f4f7fa]/88 to-[#eef2f6]/80',
};

export function CinematicBackdrop({
  imageUrl,
  dimness,
  reduceMotion,
  theme,
  accentColor = 'rgba(56, 189, 248, 0.14)',
}: CinematicBackdropProps) {
  const [activeSrc, setActiveSrc] = useState(imageUrl);
  const [incomingSrc, setIncomingSrc] = useState<string | null>(null);
  const [failedSrcs, setFailedSrcs] = useState<Record<string, boolean>>({});
  const incomingRef = useRef<HTMLImageElement | null>(null);
  const parallaxRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (imageUrl === activeSrc) return;
    setIncomingSrc(imageUrl);
  }, [imageUrl, activeSrc]);

  useEffect(() => {
    if (!incomingSrc || !incomingRef.current) return;
    const el = incomingRef.current;

    if (reduceMotion) {
      setActiveSrc(incomingSrc);
      setIncomingSrc(null);
      return;
    }

    const tween = gsap.fromTo(
      el,
      { opacity: 0, scale: 1.05, filter: 'blur(4px)' },
      {
        opacity: 1,
        scale: 1.02,
        filter: 'blur(0px)',
        duration: 0.62,
        ease: 'power2.out',
        onComplete: () => {
          setActiveSrc(incomingSrc);
          setIncomingSrc(null);
        },
      },
    );

    return () => {
      tween.kill();
    };
  }, [incomingSrc, reduceMotion]);

  useEffect(() => {
    if (reduceMotion) return;
    const el = parallaxRef.current;
    if (!el) return;
    const isFinePointer = window.matchMedia('(pointer: fine)').matches;
    if (!isFinePointer) return;

    const onMove = (e: MouseEvent) => {
      const x = (e.clientX / window.innerWidth - 0.5) * -16;
      const y = (e.clientY / window.innerHeight - 0.5) * -10;
      gsap.to(el, {
        x,
        y,
        duration: 1.15,
        ease: 'power2.out',
        overwrite: 'auto',
      });
    };

    window.addEventListener('mousemove', onMove, { passive: true });
    return () => window.removeEventListener('mousemove', onMove);
  }, [reduceMotion]);

  const activeFailed = Boolean(failedSrcs[activeSrc]);
  const incomingFailed = incomingSrc ? Boolean(failedSrcs[incomingSrc]) : false;
  const isLight = theme === 'light';
  const scrimClass = isLight ? LIGHT_SCRIM[dimness] : DARK_SCRIM[dimness];

  return (
    <div
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden transition-colors duration-300"
      style={{ backgroundColor: 'var(--savo-bg)' }}
      aria-hidden="true"
    >
      {/* Fallback atmospheric gradient */}
      <div
        className="absolute inset-0 transition-opacity duration-300"
        style={{
          background: isLight
            ? 'radial-gradient(ellipse 75% 55% at 70% 25%, rgba(14, 165, 233, 0.14), transparent 65%), linear-gradient(180deg, #f5f8fb 0%, #e7edf4 100%)'
            : 'radial-gradient(ellipse 80% 60% at 65% 25%, rgba(14, 116, 144, 0.2), transparent 65%), radial-gradient(ellipse 65% 55% at 20% 80%, rgba(15, 23, 42, 0.9), #070a10 80%)',
        }}
      />

      <div ref={parallaxRef} className="absolute -inset-6 will-change-transform">
        {!activeFailed && (
          <img
            key={activeSrc}
            src={activeSrc}
            alt=""
            referrerPolicy="no-referrer"
            onError={() =>
              setFailedSrcs((prev) => ({ ...prev, [activeSrc]: true }))
            }
            className={`h-full w-full scale-[1.02] object-cover transition-opacity duration-500 ${
              isLight ? 'opacity-35 saturate-[0.88]' : 'opacity-78'
            }`}
          />
        )}

        {incomingSrc && !incomingFailed && (
          <img
            ref={incomingRef}
            key={`in-${incomingSrc}`}
            src={incomingSrc}
            alt=""
            referrerPolicy="no-referrer"
            onError={() =>
              setFailedSrcs((prev) => ({ ...prev, [incomingSrc]: true }))
            }
            className={`absolute inset-0 h-full w-full object-cover opacity-0 will-change-[opacity,transform,filter] ${
              isLight ? 'saturate-[0.9]' : ''
            }`}
          />
        )}
      </div>

      {/* Subtle directional accent glow & soft ambient refraction pools for Liquid Glass */}
      <div
        className="absolute inset-0 transition-all duration-500"
        style={{
          background: isLight
            ? 'radial-gradient(ellipse 52% 45% at 75% 28%, rgba(14, 165, 233, 0.14), transparent 72%), radial-gradient(ellipse 44% 40% at 16% 72%, rgba(186, 230, 253, 0.28), transparent 72%), radial-gradient(ellipse 36% 32% at 48% 12%, rgba(255, 255, 255, 0.62), transparent 68%)'
            : `radial-gradient(ellipse 58% 48% at 72% 30%, ${accentColor}, transparent 70%), radial-gradient(ellipse 42% 36% at 18% 76%, rgba(56, 189, 248, 0.11), transparent 70%), radial-gradient(ellipse 34% 28% at 52% 10%, rgba(148, 163, 184, 0.08), transparent 65%)`,
        }}
      />

      {/* Measured contrast scrim adapting seamlessly to Light and Dark */}
      <div className={`absolute inset-0 bg-gradient-to-t ${scrimClass}`} />
      <div
        className="absolute inset-0 transition-all duration-300"
        style={{
          background: isLight
            ? 'linear-gradient(90deg, rgba(244,247,250,0.78) 0%, rgba(244,247,250,0.42) 55%, rgba(244,247,250,0.56) 100%)'
            : 'linear-gradient(90deg, rgba(7,10,16,0.82) 0%, rgba(7,10,16,0.34) 55%, rgba(7,10,16,0.52) 100%)',
        }}
      />

      <div
        className="absolute inset-0"
        style={{
          background: isLight
            ? 'radial-gradient(circle at 50% 42%, transparent 38%, rgba(226, 232, 240, 0.65) 100%)'
            : 'radial-gradient(circle at 50% 45%, transparent 34%, rgba(7, 10, 16, 0.72) 100%)',
        }}
      />
    </div>
  );
}
