import React, { useState, useEffect } from 'react';
import { PlaySquare, Download, History, Settings, LogIn, User, HardDrive, LogOut, Scissors } from 'lucide-react';
import { Sidebar } from './components/Sidebar';
import { Header } from './components/Header';
import { UrlAnalyzer } from './components/UrlAnalyzer';
import { ClipCutterView } from './components/ClipCutterView';
import { DownloadQueue } from './components/DownloadQueue';
import { DownloadHistory } from './components/DownloadHistory';
import { SettingsView } from './components/SettingsView';
import { AuthModal } from './components/AuthModal';
import { useDownloads } from './hooks/useDownloads';
import { useAuth } from './hooks/useAuth';
import { SystemStatus } from './types';
import { api } from './api';

export const App: React.FC = () => {
  const [currentTab, setCurrentTab] = useState<string>('analyzer');
  const [systemStatus, setSystemStatus] = useState<SystemStatus | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);

  const { queue, history, gdriveUploads, wsConnected, refreshAll } = useDownloads();
  const { user, storage, login, register, logout, refreshUser } = useAuth();

  const loadSystemStatus = async () => {
    try {
      const data = await api.getSystemStatus();
      setSystemStatus(data);
    } catch (e) {
      // Local or remote status query
    }
  };

  useEffect(() => {
    loadSystemStatus();
  }, []);

  const getTabHeader = () => {
    switch (currentTab) {
      case 'analyzer':
        return {
          title: 'Media Analyzer & Download',
          description: 'Inspect video streams, select genuine resolutions, and download in original or editing format.'
        };
      case 'cutter':
        return {
          title: 'Clip Cutter',
          description: 'Extract high-precision video segments directly without full-video download overhead.'
        };
      case 'queue':
        return {
          title: 'Active Download Queue',
          description: 'Real-time download speeds, FFmpeg stream multiplexing, and progress tracking.'
        };
      case 'history':
        return {
          title: 'Download History & User Storage',
          description: 'Browse completed media downloads, stream files, and manage your account storage quota.'
        };
      case 'settings':
        return {
          title: user?.role === 'admin' ? 'Engine, System & User Preferences' : 'User Account & Preferences',
          description: user?.role === 'admin'
            ? 'Manage yt-dlp, FFmpeg paths, server concurrency, and personal download preferences.'
            : 'Configure your default format, video quality, and account settings.'
        };
      default:
        return {
          title: 'SAVO',
          description: 'Universal Media Downloader — Save what you love.'
        };
    }
  };

  const handleOpenFolder = async () => {
    try {
      if (history.length > 0) {
        await api.openDownloadFolder(history[0].id);
      } else {
        window.alert('No files downloaded yet. Completed files will appear in your history.');
      }
    } catch (err: any) {
      console.error('Error opening folder:', err);
    }
  };

  const headerInfo = getTabHeader();

  return (
    <div className="flex h-screen bg-studio-950 text-studio-100 overflow-hidden font-sans flex-col md:flex-row">
      {/* Mobile Top Brand Bar */}
      <div className="md:hidden flex items-center justify-between px-4 py-3 bg-studio-900 border-b border-studio-800 shrink-0">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-gold-300 via-gold-500 to-gold-700 flex items-center justify-center shadow-md shadow-gold-500/20">
            <span className="font-extrabold text-charcoal-950 text-sm">S</span>
          </div>
          <div>
            <div className="flex items-center gap-1.5">
              <span className="font-extrabold text-base tracking-wider text-white">SAVO</span>
              <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-gold-500/10 text-gold-400 border border-gold-500/30">PRO</span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {user ? (
            <div className="flex items-center gap-1.5 bg-studio-950 border border-gold-500/30 px-2 py-1 rounded-full text-[11px]">
              <span className="w-1.5 h-1.5 rounded-full bg-gold-400"></span>
              <span className="text-studio-200 max-w-[90px] truncate">{user.email.split('@')[0]}</span>
              <button onClick={() => logout()} title="Logout" className="text-studio-400 hover:text-gold-300 ml-1">
                <LogOut className="w-3 h-3" />
              </button>
            </div>
          ) : (
            <button
              onClick={() => setAuthModalOpen(true)}
              className="flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-gold-500 text-charcoal-950 shadow"
            >
              <LogIn className="w-3 h-3" />
              <span>Login</span>
            </button>
          )}

          <div className="flex items-center gap-1 px-2 py-1 rounded-full text-[10px] font-medium border border-studio-800 bg-studio-950/80">
            <span className={`w-1.5 h-1.5 rounded-full ${wsConnected ? 'bg-brand-emerald animate-pulse' : 'bg-brand-amber'}`}></span>
          </div>
        </div>
      </div>

      {/* Desktop Sidebar Navigation */}
      <Sidebar
        currentTab={currentTab}
        setCurrentTab={setCurrentTab}
        queueCount={queue.length}
        freeSpaceGb={systemStatus?.free_disk_space_gb}
        user={user}
        storage={storage}
        onOpenAuthModal={() => setAuthModalOpen(true)}
      />

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden relative">
        <div className="hidden md:block">
          <Header
            title={headerInfo.title}
            description={headerInfo.description}
            systemStatus={systemStatus}
            wsConnected={wsConnected}
            user={user}
            storage={storage}
            onOpenFolder={handleOpenFolder}
            onOpenAuthModal={() => setAuthModalOpen(true)}
            onLogout={logout}
          />
        </div>

        <main className="flex-1 overflow-y-auto p-4 md:p-8 pb-24 md:pb-8">
          {currentTab === 'analyzer' && (
            <UrlAnalyzer
              onDownloadStarted={() => {
                refreshAll();
                refreshUser();
                setCurrentTab('queue');
              }}
            />
          )}

          <div className={currentTab === 'cutter' ? 'block' : 'hidden'}>
            <ClipCutterView
              isActive={currentTab === 'cutter'}
              queue={queue}
              history={history}
              onClipCreated={() => {
                refreshAll();
                refreshUser();
              }}
              onNavigateToQueue={() => setCurrentTab('queue')}
              onNavigateToHistory={() => setCurrentTab('history')}
              onRequireAuth={() => setAuthModalOpen(true)}
            />
          </div>

          {currentTab === 'queue' && (
            <DownloadQueue
              queue={queue}
              onRefresh={refreshAll}
              onNavigateToAnalyzer={() => setCurrentTab('analyzer')}
            />
          )}

          {currentTab === 'history' && (
            <DownloadHistory
              history={history}
              gdriveUploads={gdriveUploads}
              storage={storage}
              onRefresh={() => {
                refreshAll();
                refreshUser();
              }}
            />
          )}

          {currentTab === 'settings' && (
            <SettingsView />
          )}
        </main>

        {/* Mobile Bottom Navigation Bar */}
        <nav className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-studio-900/95 backdrop-blur-md border-t border-studio-800 flex items-center justify-around py-2 px-1 shadow-2xl">
          <button
            onClick={() => setCurrentTab('analyzer')}
            className={`flex flex-col items-center gap-1 py-1 px-3 rounded-lg text-xs font-medium transition-colors ${
              currentTab === 'analyzer' ? 'text-gold-400' : 'text-studio-400 hover:text-studio-200'
            }`}
          >
            <PlaySquare className="w-5 h-5" />
            <span className="text-[10px]">Analyze</span>
          </button>

          <button
            onClick={() => setCurrentTab('cutter')}
            className={`flex flex-col items-center gap-1 py-1 px-3 rounded-lg text-xs font-medium transition-colors ${
              currentTab === 'cutter' ? 'text-gold-400' : 'text-studio-400 hover:text-studio-200'
            }`}
          >
            <Scissors className="w-5 h-5" />
            <span className="text-[10px]">Clip Cutter</span>
          </button>

          <button
            onClick={() => setCurrentTab('queue')}
            className={`flex flex-col items-center gap-1 py-1 px-3 rounded-lg text-xs font-medium transition-colors relative ${
              currentTab === 'queue' ? 'text-gold-400' : 'text-studio-400 hover:text-studio-200'
            }`}
          >
            <Download className="w-5 h-5" />
            <span className="text-[10px]">Queue</span>
            {queue.length > 0 && (
              <span className="absolute top-0 right-2 w-4 h-4 rounded-full bg-gold-500 text-charcoal-950 font-bold text-[9px] flex items-center justify-center">
                {queue.length}
              </span>
            )}
          </button>

          <button
            onClick={() => setCurrentTab('history')}
            className={`flex flex-col items-center gap-1 py-1 px-3 rounded-lg text-xs font-medium transition-colors ${
              currentTab === 'history' ? 'text-gold-400' : 'text-studio-400 hover:text-studio-200'
            }`}
          >
            <History className="w-5 h-5" />
            <span className="text-[10px]">Library</span>
          </button>

          <button
            onClick={() => setCurrentTab('settings')}
            className={`flex flex-col items-center gap-1 py-1 px-3 rounded-lg text-xs font-medium transition-colors ${
              currentTab === 'settings' ? 'text-gold-400' : 'text-studio-400 hover:text-studio-200'
            }`}
          >
            <Settings className="w-5 h-5" />
            <span className="text-[10px]">Settings</span>
          </button>
        </nav>
      </div>

      {/* Authentication Modal */}
      <AuthModal
        isOpen={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onSuccess={() => {
          setAuthModalOpen(false);
          refreshAll();
          refreshUser();
        }}
        loginFn={login}
        registerFn={register}
      />
    </div>
  );
};

export default App;
