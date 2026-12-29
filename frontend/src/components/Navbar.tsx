import { useEffect, useRef, useState } from 'react';
import {
  AnimatePresence,
  motion,
  useMotionValue,
  useSpring,
  useTransform,
} from 'motion/react';
import {
  Activity,
  Clock,
  Cloud,
  Home,
  LogIn,
  LogOut,
  Menu,
  Scissors,
  Settings,
  X,
} from 'lucide-react';
import type { NavSection, ThemePreference } from '../types/savo';
import type { AuthUser } from '../services/savoApi';
import { ThemeSwitcher } from './ThemeSwitcher';

interface NavbarProps {
  activeSection: NavSection;
  onNavigate: (section: NavSection) => void;
  themePreference: ThemePreference;
  resolvedTheme?: 'light' | 'dark';
  onThemeChange: (next: ThemePreference) => void;
  reduceMotion: boolean;
  user?: AuthUser | null;
  authRequired?: boolean;
  showSignIn?: boolean;
  onOpenAuth?: () => void;
  onLogout?: () => void;
}

const NAV_ITEMS: Array<{
  id: NavSection;
  label: string;
  icon: typeof Home;
}> = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'analyzer', label: 'Analyzer', icon: Activity },
  { id: 'cutter', label: 'Cutter', icon: Scissors },
  { id: 'history', label: 'History', icon: Clock },
  { id: 'drive', label: 'Drive', icon: Cloud },
  { id: 'settings', label: 'Settings', icon: Settings },
];

const NAV_PILL_SPRING = {
  type: 'spring' as const,
  stiffness: 380,
  damping: 30,
  mass: 0.72,
};

interface DockIconProps {
  item: (typeof NAV_ITEMS)[number];
  isActive: boolean;
  mouseX: ReturnType<typeof useMotionValue<number>>;
  reduceMotion: boolean;
  canHover: boolean;
  onSelect: (id: NavSection) => void;
}

function DockIconItem({
  item,
  isActive,
  mouseX,
  reduceMotion,
  canHover,
  onSelect,
}: DockIconProps) {
  const ref = useRef<HTMLButtonElement | null>(null);
  const [hovered, setHovered] = useState(false);
  const Icon = item.icon;

  const distance = useTransform(mouseX, (val) => {
    const bounds = ref.current?.getBoundingClientRect();
    if (!bounds || val === Infinity) return 240;
    return val - (bounds.left + bounds.width / 2);
  });

  // Smooth macOS Dock magnification curve & upward float with generous non-overlapping falloff
  const scaleRaw = useTransform(distance, [-170, -70, 0, 70, 170], [1, 1.08, 1.2, 1.08, 1]);
  const liftRaw = useTransform(distance, [-170, -70, 0, 70, 170], [0, -1, -2.5, -1, 0]);

  const scale = useSpring(scaleRaw, { mass: 0.14, stiffness: 260, damping: 18 });
  const y = useSpring(liftRaw, { mass: 0.14, stiffness: 260, damping: 18 });

  const enableMagnify = canHover && !reduceMotion;

  return (
    <div className={`relative flex flex-col items-center ${hovered ? 'z-20' : 'z-10'}`}>
      <motion.button
        ref={ref}
        type="button"
        onClick={() => onSelect(item.id)}
        onPointerEnter={(e) => {
          if (e.pointerType === 'mouse' && canHover) setHovered(true);
        }}
        onPointerLeave={() => setHovered(false)}
        onFocus={() => canHover && setHovered(true)}
        onBlur={() => setHovered(false)}
        aria-label={item.label}
        aria-current={isActive ? 'page' : undefined}
        style={enableMagnify ? { scale, y, transformOrigin: 'center bottom' } : undefined}
        whileTap={reduceMotion ? undefined : { scale: 0.94 }}
        className={`relative inline-flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-2xl will-change-transform focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--savo-accent)] ${
          isActive ? 'savo-dock-item-active' : 'savo-dock-item'
        }`}
      >
        {/* Smoothly travelling unified blue/cyan Liquid Glass active highlight */}
        {isActive && (
          <motion.span
            layoutId="nav-active-glass"
            aria-hidden="true"
            transition={reduceMotion ? { duration: 0 } : NAV_PILL_SPRING}
            className="savo-lg-pill pointer-events-none absolute inset-0 rounded-2xl"
          />
        )}
        <Icon className="relative z-10 h-[18px] w-[18px]" strokeWidth={isActive ? 2.2 : 1.85} />
      </motion.button>

      {/* Smoothly travelling active blue/cyan dot anchored below dock icons */}
      <span aria-hidden="true" className="relative mt-1 h-1 w-2">
        {isActive && (
          <motion.span
            layoutId="nav-active-dot"
            transition={reduceMotion ? { duration: 0 } : NAV_PILL_SPRING}
            className="absolute inset-x-0.5 inset-y-0 block rounded-full"
            style={{
              backgroundColor: 'var(--savo-accent)',
              boxShadow: '0 0 8px var(--savo-accent-glow)',
            }}
          />
        )}
      </span>

      {/* Pointer-only floating tooltip */}
      <AnimatePresence>
        {canHover && hovered && (
          <motion.span
            role="tooltip"
            initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 6, scale: 0.96 }}
            animate={reduceMotion ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 4, scale: 0.96 }}
            transition={{ duration: reduceMotion ? 0.08 : 0.16, ease: [0.22, 1, 0.36, 1] }}
            className="savo-tooltip pointer-events-none absolute left-1/2 top-[56px] z-50 -translate-x-1/2 whitespace-nowrap rounded-lg px-2.5 py-1 text-[11px] font-medium"
          >
            {item.label}
          </motion.span>
        )}
      </AnimatePresence>
    </div>
  );
}

export function Navbar({
  activeSection,
  onNavigate,
  themePreference,
  onThemeChange,
  reduceMotion,
  user = null,
  authRequired = false,
  showSignIn = false,
  onOpenAuth,
  onLogout,
}: NavbarProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [canHover, setCanHover] = useState(false);
  const mouseX = useMotionValue(Infinity);

  useEffect(() => {
    const mql = window.matchMedia('(hover: hover) and (pointer: fine)');
    const sync = () => setCanHover(mql.matches);
    sync();
    mql.addEventListener('change', sync);
    return () => mql.removeEventListener('change', sync);
  }, []);

  const handleSelect = (id: NavSection) => {
    onNavigate(id);
    setMobileMenuOpen(false);
  };

  return (
    <>
      <header
        className={`sticky top-0 z-50 h-[80px] w-full ${
          mobileMenuOpen ? 'savo-mobile-drawer-header md:savo-nav-glass' : 'savo-nav-glass'
        }`}
      >
        <div className="mx-auto flex h-full max-w-[1440px] items-center justify-between gap-4 px-4 sm:px-8 lg:px-12">
          {/* Brand Wordmark */}
          <button
            type="button"
            onClick={() => handleSelect('home')}
            className="font-display shrink-0 whitespace-nowrap text-lg font-semibold tracking-[0.22em] text-[var(--savo-ink)] transition-opacity hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--savo-accent)]"
          >
            SAVO
          </button>

          {/* Centered Floating Glass Capsule with 3D Glass Icon Tiles & Unified Blue/Cyan Highlight */}
          <nav
            aria-label="Primary navigation"
            onPointerMove={(e) => {
              if (e.pointerType === 'mouse' && canHover && !reduceMotion) {
                mouseX.set(e.clientX);
              }
            }}
            onPointerLeave={() => mouseX.set(Infinity)}
            className="savo-nav-dock savo-lg-track relative hidden items-end gap-3.5 rounded-[24px] px-4 pb-1.5 pt-2 md:flex lg:gap-5 lg:px-5"
          >
            {NAV_ITEMS.map((item) => (
              <DockIconItem
                key={item.id}
                item={item}
                isActive={activeSection === item.id}
                mouseX={mouseX}
                reduceMotion={reduceMotion}
                canHover={canHover}
                onSelect={handleSelect}
              />
            ))}
          </nav>

          {/* Right Account Control + Theme Control + Mobile Toggle */}
          <div className="flex shrink-0 items-center gap-2">
            {user && user.id !== 'local' && onLogout ? (
              <button
                type="button"
                onClick={onLogout}
                title={`Signed in as ${user.email} — Sign out`}
                aria-label={`Sign out ${user.email}`}
                className="savo-btn-glass hidden h-9 items-center gap-1.5 rounded-full px-3 text-xs font-medium sm:inline-flex"
              >
                <span className="max-w-[110px] truncate">{user.display_name || user.email.split('@')[0]}</span>
                <LogOut className="h-3.5 w-3.5 shrink-0" />
              </button>
            ) : (authRequired || showSignIn) && onOpenAuth ? (
              <button
                type="button"
                onClick={onOpenAuth}
                aria-label="Sign in"
                className="savo-btn-glass inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-xs font-medium"
              >
                <LogIn className="h-3.5 w-3.5 shrink-0" />
                <span>Sign In</span>
              </button>
            ) : null}
            <ThemeSwitcher
              value={themePreference}
              onChange={onThemeChange}
              variant="compact"
              reduceMotion={reduceMotion}
            />
            <button
              type="button"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              aria-label={mobileMenuOpen ? 'Close menu' : 'Open menu'}
              aria-expanded={mobileMenuOpen}
              className="savo-icon-glass inline-flex h-10 w-10 items-center justify-center rounded-full md:hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--savo-accent)]"
            >
              {mobileMenuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
            </button>
          </div>
        </div>
      </header>

      {/* Mobile drawer & full-viewport scrim rendered outside <header> so fixed positioning works properly */}
      <AnimatePresence>
        {mobileMenuOpen && (
          <>
            <motion.div
              aria-hidden="true"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: reduceMotion ? 0.08 : 0.18 }}
              onClick={() => setMobileMenuOpen(false)}
              className="savo-mobile-scrim fixed inset-x-0 bottom-0 top-[80px] z-40 md:hidden"
            />
            <motion.nav
              aria-label="Mobile navigation drawer"
              initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -10 }}
              animate={reduceMotion ? { opacity: 1 } : { opacity: 1, y: 0 }}
              exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -8 }}
              transition={{ duration: reduceMotion ? 0.1 : 0.22, ease: [0.22, 1, 0.36, 1] }}
              className="savo-mobile-drawer fixed inset-x-0 top-[80px] z-50 px-4 py-5 md:hidden"
            >
              <div className="grid grid-cols-2 gap-2.5">
                {NAV_ITEMS.map((item) => {
                  const Icon = item.icon;
                  const isActive = activeSection === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleSelect(item.id)}
                      aria-current={isActive ? 'page' : undefined}
                      className={`relative flex min-h-[48px] items-center gap-3 overflow-hidden rounded-2xl border px-4 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--savo-accent)] ${
                        isActive
                          ? 'border-transparent text-[var(--savo-accent)]'
                          : 'savo-seg-idle'
                      }`}
                    >
                      {isActive && (
                        <motion.span
                          layoutId="mobile-nav-liquid"
                          transition={reduceMotion ? { duration: 0 } : NAV_PILL_SPRING}
                          className="savo-lg-pill pointer-events-none absolute inset-0 rounded-2xl"
                        />
                      )}
                      <Icon className="relative z-10 h-[18px] w-[18px] shrink-0" />
                      <span className="relative z-10 truncate">{item.label}</span>
                    </button>
                  );
                })}
              </div>
              <div
                className="mt-4 pt-4"
                style={{ borderTop: '1px solid var(--savo-divider)' }}
              >
                <ThemeSwitcher
                  value={themePreference}
                  onChange={onThemeChange}
                  variant="segmented"
                  reduceMotion={reduceMotion}
                />
              </div>
            </motion.nav>
          </>
        )}
      </AnimatePresence>
    </>
  );
}
