import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { AlertCircle, Loader2, Lock, X } from 'lucide-react';
import { savoApi, setSessionToken, type AuthUser } from '../services/savoApi';

interface AuthModalProps {
  open: boolean;
  dismissible: boolean;
  googleLoginEnabled: boolean;
  sessionExpired?: boolean;
  externalError?: string | null;
  onClose: () => void;
  onAuthenticated: (user: AuthUser, token: string) => void;
  onStartGoogleLogin: () => Promise<void>;
}

function GoogleMark() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.85-.08-1.68-.22-2.48H12v4.69h6.44a5.5 5.5 0 0 1-2.39 3.61v3h3.87c2.26-2.08 3.57-5.15 3.57-8.82z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.87-3c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.71-4.95H1.29v3.1A12 12 0 0 0 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.29 14.29A7.2 7.2 0 0 1 4.91 12c0-.8.14-1.57.38-2.29V6.61H1.29A12 12 0 0 0 0 12c0 1.94.46 3.77 1.29 5.39l4-3.1z"
      />
      <path
        fill="#EA4335"
        d="M12 4.76c1.76 0 3.34.61 4.58 1.8l3.43-3.43C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.29 6.61l4 3.1C6.23 6.87 8.88 4.76 12 4.76z"
      />
    </svg>
  );
}

export function AuthModal({
  open,
  dismissible,
  googleLoginEnabled,
  sessionExpired = false,
  externalError = null,
  onClose,
  onAuthenticated,
  onStartGoogleLogin,
}: AuthModalProps) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [showEmailForm, setShowEmailForm] = useState(!googleLoginEnabled);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const displayedError = error || externalError;

  const handleGoogleClick = async () => {
    setError(null);
    setGoogleBusy(true);
    try {
      await onStartGoogleLogin();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start Google Sign-In.');
    } finally {
      setGoogleBusy(false);
    }
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res =
        mode === 'register'
          ? await savoApi.registerWithEmail(email, password)
          : await savoApi.loginWithEmail(email, password);
      setSessionToken(res.token);
      onAuthenticated(res.user, res.token);
      setEmail('');
      setPassword('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label="Sign in to SAVO"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/55 px-4 backdrop-blur-md"
          onClick={() => {
            if (dismissible) onClose();
          }}
        >
          <motion.div
            initial={{ opacity: 0, y: 14, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.97 }}
            transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="savo-glass savo-lg-track relative w-full max-w-md rounded-[28px] p-6 sm:p-7"
          >
            {dismissible && (
              <button
                type="button"
                onClick={onClose}
                aria-label="Close sign-in dialog"
                className="savo-icon-glass absolute right-5 top-5 inline-flex h-8 w-8 items-center justify-center rounded-full"
              >
                <X className="h-4 w-4" />
              </button>
            )}

            <div className="mb-5">
              <div
                className="savo-glass-well mb-3 inline-flex h-10 w-10 items-center justify-center rounded-2xl"
                style={{ color: 'var(--savo-accent)' }}
              >
                <Lock className="h-4 w-4" />
              </div>
              <h2
                className="font-display text-2xl font-semibold tracking-tight"
                style={{ color: 'var(--savo-ink)' }}
              >
                Sign in to SAVO
              </h2>
              <p className="mt-1 text-xs sm:text-sm" style={{ color: 'var(--savo-ink-muted)' }}>
                {sessionExpired
                  ? 'Your session expired. Sign in again to continue.'
                  : 'Access your private downloads, clip history, and settings.'}
              </p>
            </div>

            {displayedError && (
              <div className="mb-4 flex items-start gap-2 rounded-2xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{displayedError}</span>
              </div>
            )}

            <button
              type="button"
              onClick={handleGoogleClick}
              disabled={googleBusy || !googleLoginEnabled}
              className="savo-btn-primary inline-flex min-h-[46px] w-full items-center justify-center gap-2.5 rounded-2xl px-5 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-55"
            >
              {googleBusy ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <GoogleMark />
              )}
              <span>
                {googleLoginEnabled ? 'Continue with Google' : 'Google Sign-In Not Configured'}
              </span>
            </button>

            <p
              className="mt-2.5 text-center text-[11px] leading-relaxed"
              style={{ color: 'var(--savo-ink-muted)' }}
            >
              Sign-in only verifies your identity (openid, email, profile). Google Drive access is connected separately inside Drive.
            </p>

            <div className="my-5 flex items-center gap-3">
              <div className="h-px flex-1" style={{ background: 'var(--savo-divider)' }} />
              <button
                type="button"
                onClick={() => setShowEmailForm((v) => !v)}
                className="text-[11px] font-medium transition-opacity hover:opacity-80"
                style={{ color: 'var(--savo-ink-muted)' }}
              >
                {showEmailForm ? 'Hide email sign-in' : 'Or use email & password'}
              </button>
              <div className="h-px flex-1" style={{ background: 'var(--savo-divider)' }} />
            </div>

            {showEmailForm && (
              <form onSubmit={handleEmailSubmit} className="space-y-3">
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Email address"
                  autoComplete="email"
                  className="savo-glass-well w-full rounded-xl px-3.5 py-2.5 text-sm focus:outline-none focus:ring-1 focus:ring-[var(--savo-accent)]/50"
                  style={{ color: 'var(--savo-ink)' }}
                />
                <input
                  type="password"
                  required
                  minLength={mode === 'register' ? 8 : 1}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === 'register' ? 'Password (min 8 chars)' : 'Password'}
                  autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                  className="savo-glass-well w-full rounded-xl px-3.5 py-2.5 text-sm focus:outline-none focus:ring-1 focus:ring-[var(--savo-accent)]/50"
                  style={{ color: 'var(--savo-ink)' }}
                />
                <button
                  type="submit"
                  disabled={submitting}
                  className="savo-btn-glass inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-2xl px-4 text-sm font-medium disabled:opacity-60"
                >
                  {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                  <span>{mode === 'register' ? 'Create Account' : 'Sign In with Email'}</span>
                </button>
                <p className="text-center text-xs" style={{ color: 'var(--savo-ink-muted)' }}>
                  {mode === 'login' ? (
                    <>
                      New to SAVO?{' '}
                      <button
                        type="button"
                        onClick={() => {
                          setMode('register');
                          setError(null);
                        }}
                        className="font-medium underline"
                        style={{ color: 'var(--savo-accent)' }}
                      >
                        Create an account
                      </button>
                    </>
                  ) : (
                    <>
                      Already have an account?{' '}
                      <button
                        type="button"
                        onClick={() => {
                          setMode('login');
                          setError(null);
                        }}
                        className="font-medium underline"
                        style={{ color: 'var(--savo-accent)' }}
                      >
                        Sign in
                      </button>
                    </>
                  )}
                </p>
              </form>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
