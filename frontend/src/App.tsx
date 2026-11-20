import React, { useState, useEffect } from 'react';
import { Sidebar } from './components/Sidebar';
import { Header } from './components/Header';
import { UrlAnalyzer } from './components/UrlAnalyzer';
import { DownloadQueue } from './components/DownloadQueue';
import { DownloadHistory } from './components/DownloadHistory';
import { SettingsView } from './components/SettingsView';
import { useDownloads } from './hooks/useDownloads';
import { SystemStatus } from './types';
import { api } from './api';

export const App: React.FC = () => {
  const [currentTab, setCurrentTab] = useState<string>('analyzer');
  const [systemStatus, setSystemStatus] = useState<SystemStatus | null>(null);

  const { queue, history, wsConnected, refreshAll } = useDownloads();

  const loadSystemStatus = async () => {
    try {
      const data = await api.getSystemStatus();
      setSystemStatus(data);
    } catch (e) {
      console.error('Failed to load system status:', e);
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
      case 'queue':
        return {
          title: 'Active Download Queue',
          description: 'Real-time download speeds, FFmpeg stream multiplexing, and progress tracking.'
        };
      case 'history':
        return {
          title: 'Download History & Library',
          description: 'Browse completed media downloads and reveal files directly in Windows Explorer.'
        };
      case 'settings':
        return {
          title: 'Engine & Preferences',
          description: 'Manage yt-dlp, FFmpeg, Node.js paths, concurrency limits, and output folders.'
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
        // Fallback: trigger history open endpoint or notify user
        window.alert('No files downloaded yet. Completed files will open here in Windows Explorer.');
      }
    } catch (err: any) {
      console.error('Error opening folder:', err);
    }
  };

  const headerInfo = getTabHeader();

  return (
    <div className="flex h-screen bg-studio-950 text-studio-100 overflow-hidden font-sans">
      {/* Sidebar Navigation */}
      <Sidebar
        currentTab={currentTab}
        setCurrentTab={setCurrentTab}
        queueCount={queue.length}
        freeSpaceGb={systemStatus?.free_disk_space_gb}
      />

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <Header
          title={headerInfo.title}
          description={headerInfo.description}
          systemStatus={systemStatus}
          wsConnected={wsConnected}
          onOpenFolder={handleOpenFolder}
        />

        <main className="flex-1 overflow-y-auto p-6 md:p-8">
          {currentTab === 'analyzer' && (
            <UrlAnalyzer
              onDownloadStarted={() => {
                refreshAll();
                setCurrentTab('queue');
              }}
            />
          )}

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
              onRefresh={refreshAll}
            />
          )}

          {currentTab === 'settings' && (
            <SettingsView />
          )}
        </main>
      </div>
    </div>
  );
};

export default App;
