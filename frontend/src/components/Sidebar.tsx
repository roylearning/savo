import React from 'react';
import {
  PlaySquare,
  Download,
  History,
  Settings,
  HardDrive,
  FolderOpen,
  User,
  ShieldCheck,
  Scissors
} from 'lucide-react';
import { UserProfile, StorageUsage } from '../types';

interface SidebarProps {
  currentTab: string;
  setCurrentTab: (tab: string) => void;
  queueCount: number;
  freeSpaceGb?: number;
  user: UserProfile | null;
  storage: StorageUsage | null;
  onOpenAuthModal: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  currentTab,
  setCurrentTab,
  queueCount,
  freeSpaceGb,
  user,
  storage,
  onOpenAuthModal
}) => {
  const navItems = [
    { id: 'analyzer', label: 'Analyzer & Download', icon: PlaySquare },
    { id: 'cutter', label: 'YouTube Clip Cutter', icon: Scissors },
    { id: 'queue', label: 'Download Queue', icon: Download, badge: queueCount > 0 ? queueCount : null },
    { id: 'history', label: 'History & Storage', icon: History },
    { id: 'settings', label: user?.role === 'admin' ? 'Settings & System' : 'Preferences', icon: Settings },
  ];

  return (
    <aside className="hidden md:flex w-64 bg-studio-900 border-r border-studio-800 flex-col justify-between shrink-0 select-none">
      <div>
        {/* SAVO Brand Header */}
        <div className="p-6 border-b border-studio-800/80">
          <div className="flex items-center gap-3">
            {/* Temporary Elegant Placeholder Logo Emblem */}
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-gold-300 via-gold-500 to-gold-700 flex items-center justify-center shadow-lg shadow-gold-500/20 ring-1 ring-gold-400/40">
              <span className="font-extrabold text-charcoal-950 text-xl tracking-tighter">S</span>
            </div>
            <div>
              <div className="flex items-center gap-1.5">
                <h1 className="font-extrabold text-lg tracking-wider text-white">
                  SAVO
                </h1>
                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-gold-500/10 text-gold-400 border border-gold-500/30">
                  PRO
                </span>
              </div>
              <p className="text-[11px] text-studio-400 font-medium">Universal Media Downloader</p>
            </div>
          </div>
          <p className="text-[11px] text-gold-400/80 italic mt-2.5 font-medium pl-0.5">
            Save what you love.
          </p>
        </div>

        {/* Navigation Items */}
        <nav className="p-4 space-y-1.5">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = currentTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setCurrentTab(item.id)}
                className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-sm font-medium transition-all ${
                  active
                    ? 'bg-studio-850 text-white shadow-sm border border-gold-500/30 ring-1 ring-gold-500/20'
                    : 'text-studio-400 hover:text-studio-100 hover:bg-studio-850/60'
                }`}
              >
                <div className="flex items-center gap-3">
                  <Icon className={`w-4 h-4 ${active ? 'text-gold-400' : 'text-studio-400'}`} />
                  <span>{item.label}</span>
                </div>
                {item.badge !== null && item.badge !== undefined && (
                  <span className="px-2 py-0.5 text-xs font-bold rounded-full bg-gold-500 text-charcoal-950 animate-pulse">
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Bottom Storage & User Info */}
      <div className="p-4 m-4 rounded-xl glass-card border border-studio-800 text-xs space-y-3">
        {user ? (
          <div>
            <div className="flex items-center justify-between text-studio-400 mb-1.5">
              <div className="flex items-center gap-1.5">
                <HardDrive className="w-3.5 h-3.5 text-gold-400" />
                <span>Account Storage</span>
              </div>
              <span className="font-mono text-studio-200 font-semibold">
                {storage ? `${storage.storage_used_gb.toFixed(1)} / ${storage.storage_limit_gb.toFixed(0)} GB` : 'Loading...'}
              </span>
            </div>
            <div className="w-full h-1.5 bg-studio-800 rounded-full overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-gold-600 to-gold-400 rounded-full transition-all duration-500"
                style={{ width: `${Math.min(100, Math.max(2, storage?.usage_percentage || 0))}%` }}
              ></div>
            </div>
            <p className="mt-1.5 text-[10px] text-studio-500 truncate" title={user.email}>
              Signed in as {user.email}
            </p>
          </div>
        ) : (
          <div>
            <div className="flex items-center justify-between text-studio-400 mb-2">
              <div className="flex items-center gap-1.5">
                <User className="w-3.5 h-3.5 text-gold-400" />
                <span>Guest Visitor</span>
              </div>
            </div>
            <button
              onClick={onOpenAuthModal}
              className="w-full py-2 px-3 rounded-lg bg-gradient-to-r from-gold-500 to-gold-600 text-charcoal-950 text-xs font-bold shadow-md hover:brightness-110 transition-all text-center"
            >
              Sign In to Download
            </button>
          </div>
        )}
      </div>
    </aside>
  );
};
