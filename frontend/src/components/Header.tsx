import React from 'react';
import { Folder, CheckCircle, Wifi, WifiOff } from 'lucide-react';
import { SystemStatus } from '../types';

interface HeaderProps {
  title: string;
  description: string;
  systemStatus: SystemStatus | null;
  wsConnected: boolean;
  onOpenFolder?: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  title,
  description,
  systemStatus,
  wsConnected,
  onOpenFolder
}) => {
  return (
    <header className="h-18 px-8 border-b border-studio-800 bg-studio-950/80 backdrop-blur-md flex items-center justify-between shrink-0">
      <div>
        <h2 className="text-lg font-bold text-white tracking-tight">{title}</h2>
        <p className="text-xs text-studio-400">{description}</p>
      </div>

      <div className="flex items-center gap-3">
        {/* Connection status */}
        <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border border-studio-800 bg-studio-900/60 text-studio-300">
          {wsConnected ? (
            <>
              <span className="w-2 h-2 rounded-full bg-brand-emerald animate-pulse"></span>
              <span>Live Engine Connected</span>
            </>
          ) : (
            <>
              <span className="w-2 h-2 rounded-full bg-brand-amber"></span>
              <span>Polling Fallback Active</span>
            </>
          )}
        </div>

        {/* Engine status indicators */}
        {systemStatus && (
          <div className="hidden md:flex items-center gap-2 text-xs text-studio-400">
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
            <span>Open Folder</span>
          </button>
        )}
      </div>
    </header>
  );
};
