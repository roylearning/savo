import React, { useState } from 'react';
import { LogIn, UserPlus, Lock, Mail, AlertCircle, Loader2, Sparkles, X } from 'lucide-react';

interface AuthModalProps {
  isOpen: boolean;
  onClose?: () => void;
  onSuccess: () => void;
  loginFn: (email: string, password: string) => Promise<any>;
  registerFn: (email: string, password: string) => Promise<any>;
  isDismissible?: boolean;
}

export const AuthModal: React.FC<AuthModalProps> = ({
  isOpen,
  onClose,
  onSuccess,
  loginFn,
  registerFn,
  isDismissible = true
}) => {
  const [isRegister, setIsRegister] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!email.trim() || !password.trim()) {
      setError('Please provide both email and password.');
      return;
    }

    if (isRegister && password.length < 8) {
      setError('Password must be at least 8 characters in length.');
      return;
    }

    setLoading(true);
    try {
      if (isRegister) {
        await registerFn(email.trim(), password);
      } else {
        await loginFn(email.trim(), password);
      }
      onSuccess();
    } catch (err: any) {
      setError(err.message || (isRegister ? 'Registration failed.' : 'Login failed.'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-fade-in">
      <div className="relative w-full max-w-md p-6 sm:p-8 rounded-3xl bg-studio-950/95 border border-gold-500/30 shadow-2xl shadow-gold-500/10 text-white space-y-6">
        {isDismissible && onClose && (
          <button
            onClick={onClose}
            className="absolute top-5 right-5 p-2 text-studio-400 hover:text-white rounded-xl bg-studio-900/60 border border-studio-800 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        )}

        {/* Branding header */}
        <div className="text-center space-y-2">
          <div className="inline-flex items-center justify-center w-12 h-12 rounded-2xl bg-gold-500/10 border border-gold-500/30 text-gold-400 mb-1 shadow-inner">
            <Sparkles className="w-6 h-6" />
          </div>
          <h2 className="text-xl font-bold tracking-tight text-white">
            {isRegister ? 'Join SAVO' : 'Welcome Back'}
          </h2>
          <p className="text-xs text-studio-400 max-w-xs mx-auto">
            {isRegister
              ? 'Create an account to download media, store your personal history, and manage your storage.'
              : 'Sign in to access your media queue, personal storage, and download history.'}
          </p>
        </div>

        {/* Tab switch */}
        <div className="flex p-1 bg-studio-900/80 rounded-xl border border-studio-800 text-xs font-semibold">
          <button
            type="button"
            onClick={() => { setIsRegister(false); setError(null); }}
            className={`flex-1 py-2 rounded-lg transition-all ${
              !isRegister ? 'bg-gold-500/20 text-gold-300 font-bold border border-gold-500/40 shadow-sm' : 'text-studio-400 hover:text-white'
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => { setIsRegister(true); setError(null); }}
            className={`flex-1 py-2 rounded-lg transition-all ${
              isRegister ? 'bg-gold-500/20 text-gold-300 font-bold border border-gold-500/40 shadow-sm' : 'text-studio-400 hover:text-white'
            }`}
          >
            Create Account
          </button>
        </div>

        {/* Error notification */}
        {error && (
          <div className="p-3.5 rounded-xl bg-red-950/40 border border-red-800/60 text-xs text-red-300 flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
            <span className="leading-relaxed">{error}</span>
          </div>
        )}

        {/* Form */}
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-studio-300">Email Address</label>
            <div className="relative">
              <Mail className="absolute left-3.5 top-3 w-4 h-4 text-studio-500" />
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full pl-10 pr-3.5 py-2.5 bg-studio-900 border border-studio-800 rounded-xl text-xs text-white placeholder-studio-500 focus:outline-none focus:ring-1 focus:ring-gold-500 shadow-inner"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-studio-300">Password</label>
            <div className="relative">
              <Lock className="absolute left-3.5 top-3 w-4 h-4 text-studio-500" />
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={isRegister ? 'Minimum 8 characters' : 'Enter your password'}
                className="w-full pl-10 pr-3.5 py-2.5 bg-studio-900 border border-studio-800 rounded-xl text-xs text-white placeholder-studio-500 focus:outline-none focus:ring-1 focus:ring-gold-500 shadow-inner"
              />
            </div>
            {isRegister && (
              <p className="text-[11px] text-studio-500 pt-0.5">Password must be at least 8 characters.</p>
            )}
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full py-3 rounded-xl bg-gradient-to-r from-gold-500 to-amber-500 hover:from-gold-400 hover:to-amber-400 text-black font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-2 shadow-lg shadow-gold-500/20 transition-all disabled:opacity-50"
          >
            {loading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin text-black" />
                <span>Processing...</span>
              </>
            ) : isRegister ? (
              <>
                <UserPlus className="w-4 h-4" />
                <span>Create My Account</span>
              </>
            ) : (
              <>
                <LogIn className="w-4 h-4" />
                <span>Sign In to SAVO</span>
              </>
            )}
          </button>
        </form>

        <p className="text-center text-[11px] text-studio-500">
          Your media and history remain private and strictly isolated to your account.
        </p>
      </div>
    </div>
  );
};
