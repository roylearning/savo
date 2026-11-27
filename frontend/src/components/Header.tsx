import React from 'react';
import { Folder, CheckCircle, Wifi, WifiOff, User, LogIn, LogOut, HardDrive, Shield } from 'lucide-react';
import { SystemStatus, UserProfile, StorageUsage } from '../types';

interface HeaderProps {
  title: string;
  description: string;
  systemStatus: SystemStatus | null;
  wsConnected: boolean;
  user: UserProfile | null;
  storage: StorageUsage | null;
  onOpenFolder?: () => void;
  onOpenAuthModal: () => void;
  onLogout: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  title,
  description,
  systemStatus,
  wsConnected,
  user,
  storage,
  onOpenFolder,
  onOpenAuthModal,
  onLogout
}) => {
  return (
    <header className="h-18 px-8 border-b border-studio-800 bg-studio-950/80 backdrop-blur-md flex items-center justify-between shrink-0">
      <div>
        <h2 className="text-lg font-bold text-white tracking-tight">{title}</h2>
        <p className="text-xs text-studio-400">{description}</p>
      </div>

      <div className="flex items-center gap-3">
        {/* User Account / Auth Status */}
        {user ? (
          <div className="flex items-center gap-2 px-3 py-1.5 rounded-full border border-gold-500/30 bg-studio-900/80 text-xs">
            <div className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-gold-400"></span>
              <span className="text-studio-200 font-medium max-w-[140px] truncate" title={user.email}>
                {user.email}
              </span>
              {user.role === 'admin' && (
                <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-gold-500/20 text-gold-400 border border-gold-500/30 flex items-center gap-0.5">
                  <Shield className="w-2.5 h-2.5" /> ADMIN
                </span>
              )}
            </div>

            {storage && (
              <span className="hidden lg:inline text-[11px] text-studio-400 border-l border-studio-700 pl-2">
                {storage.storage_used_gb.toFixed(1)} / {storage.storage_limit_gb.toFixed(0)} GB
              </span>
            )}

            <button
              onClick={onLogout}
              className="ml-1 p-1 rounded-full text-studio-400 hover:text-gold-300 hover:bg-studio-800 transition-colors"
              title="Sign out of account"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>
        ) : (
          <button
            onClick={onOpenAuthModal}
            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold bg-gradient-to-r from-gold-500 to-gold-600 text-charcoal-950 hover:brightness-110 shadow-md shadow-gold-500/20 transition-all"
          >
            <LogIn className="w-3.5 h-3.5" />
            <span>Sign In / Register</span>
          </button>
        )}

        {/* Connection status */}
        <div className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border border-studio-800 bg-studio-900/60 text-studio-300">
          {wsConnected ? (
            <>
              <span className="w-2 h-2 rounded-full bg-brand-emerald animate-pulse"></span>
              <span>Live Engine Connected</span>
            </>
          ) : (
            <>
              <span className="w-2 h-2 rounded-full bg-brand-amber"></span>
              <span>Polling Standby</span>
            </>
          )}
        </div>

        {/* Engine status indicators */}
        {systemStatus && (
          <div className="hidden xl:flex items-center gap-2 text-xs text-studio-400">
            <span className="px-2.5 py-1 rounded-md bg-studio-900 border border-studio-800">
              yt-dlp: <span className="text-studio-200 font-mono">{systemStatus.ytdlp_version || 'Ready'}</span>
            </span>
            <span className="px-2.5 py-1 rounded-md bg-studio-900 border border-studio-800">
              FFmpeg: <span className="text-brand-emerald font-semibold">Active</span>
            </span>
          </div>
        )}

        {/* Open Download Directory Button */}
        {onOpenFolder && (
          <button
            onClick={onOpenFolder}
            className="flex items-center gap-2 px-3.5 py-1.5 rounded-xl bg-studio-850 hover:bg-studio-800 border border-gold-500/20 hover:border-gold-500/40 text-xs font-semibold text-gold-300 hover:text-gold-200 transition-colors shadow-sm"
            title="Open download folder in Windows Explorer"
          >
            <Folder className="w-3.5 h-3.5 text-gold-400" />
            <span className="hidden md:inline">Open Folder</span>
          </button>
        )}
      </div>
    </header>
  );
};
