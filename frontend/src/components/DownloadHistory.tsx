import React, { useState, useEffect, useMemo } from 'react';
import {
  FolderOpen,
  Trash2,
  Search,
  Film,
  Scissors,
  Music,
  FileCheck,
  HardDrive,
  AlertTriangle,
  RotateCcw,
  CheckCircle2,
  FileText,
  Download,
  Layers,
  ChevronRight,
  Sparkles,
  Info,
  ExternalLink,
  Loader2,
  X,
  Clock,
  ShieldCheck
} from 'lucide-react';
import { DownloadItem, StorageUsage, GoogleDriveUploadItem } from '../types';
import { api } from '../api';
import { GoogleDriveModal, GoogleDriveIcon } from './GoogleDriveModal';

export type CategoryKey = 'all' | 'clips' | 'audio' | 'videos';

interface DownloadHistoryProps {
  history: DownloadItem[];
  gdriveUploads?: GoogleDriveUploadItem[];
  onRefresh: () => void;
  storage?: StorageUsage | null;
}

export const DownloadHistory: React.FC<DownloadHistoryProps> = ({
  history,
  gdriveUploads = [],
  onRefresh,
  storage
}) => {
  const [selectedCategory, setSelectedCategory] = useState<CategoryKey>('all');
  const [search, setSearch] = useState('');
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [alsoDeleteFile, setAlsoDeleteFile] = useState(false);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [driveModalItem, setDriveModalItem] = useState<DownloadItem | null>(null);
  const [verifyingDriveId, setVerifyingDriveId] = useState<string | null>(null);

  // Map latest Google Drive upload per download ID
  const latestDriveByDownload = useMemo(() => {
    const map: Record<string, GoogleDriveUploadItem> = {};
    for (const u of gdriveUploads) {
      if (!map[u.download_id]) {
        map[u.download_id] = u;
      }
    }
    return map;
  }, [gdriveUploads]);

  // Category counts based on actual items
  const categoryCounts = useMemo(() => {
    let clips = 0;
    let audio = 0;
    let videos = 0;

    history.forEach((item) => {
      const cat = item.category || 'videos';
      if (cat === 'clips') clips++;
      else if (cat === 'audio') audio++;
      else videos++;
    });

    return {
      all: history.length,
      clips,
      audio,
      videos
    };
  }, [history]);

  const formatFileSize = (bytes: number) => {
    if (!bytes || bytes === 0) return '0 MB';
    const mb = bytes / (1024 * 1024);
    if (mb >= 1000) {
      return `${(mb / 1024).toFixed(2)} GB`;
    }
    return `${mb.toFixed(1)} MB`;
  };

  const formatDate = (isoString?: string | null) => {
    if (!isoString) return '';
    try {
      const d = new Date(isoString);
      return d.toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      });
    } catch {
      return isoString;
    }
  };

  const getFilename = (pathStr?: string | null) => {
    if (!pathStr) return '';
    const parts = pathStr.split(/[/\\]/);
    return parts[parts.length - 1];
  };

  const getFolderPath = (pathStr?: string | null) => {
    if (!pathStr) return '';
    const parts = pathStr.split(/[/\\]/);
    parts.pop();
    return parts.join('\\');
  };

  const showNotice = (msg: string) => {
    setActionNotice(msg);
    setTimeout(() => setActionNotice(null), 3500);
  };

  const handleOpenFolder = async (id: string) => {
    try {
      await api.openDownloadFolder(id);
      showNotice('Opened in Windows File Explorer');
    } catch (err: any) {
      showNotice(err.message || 'Could not open folder');
    }
  };

  const handleSaveToDevice = async (item: DownloadItem) => {
    if (downloadingId) return;
    if (item.file_exists === false) {
      showNotice('File is no longer present on server storage');
      return;
    }
    const url = api.getDownloadFileUrl(item.id, item.access_token);
    setDownloadingId(item.id);
    showNotice('Requesting media file from server...');
    try {
      const res = await fetch(url);
      if (!res.ok) {
        let detail = 'File is not yet ready or has been removed from server.';
        try {
          const errJson = await res.json();
          detail = errJson.detail || detail;
        } catch {}
        showNotice(detail);
        return;
      }
      const blob = await res.blob();
      const rawName = getFilename(item.output_path);
      const downloadFilename = rawName && rawName.trim() ? rawName : (item.title ? `${item.title}.mp4` : 'download.mp4');
      const blobUrl = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = downloadFilename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.URL.revokeObjectURL(blobUrl);
      showNotice('Download started to your device');
    } catch (err: any) {
      showNotice(err.message || 'Failed to download file to device');
    } finally {
      setDownloadingId(null);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      const res = await api.deleteHistoryItem(id, alsoDeleteFile);
      setDeleteConfirmId(null);
      setAlsoDeleteFile(false);
      onRefresh();
      showNotice(res.deleted_from_disk ? 'Entry and media file removed' : 'Entry removed from history');
    } catch (err: any) {
      showNotice(err.message || 'Failed to remove entry');
    }
  };

  // Filter items by category and search
  const filteredHistory = useMemo(() => {
    return history.filter((item) => {
      // Category match
      if (selectedCategory !== 'all') {
        const itemCat = item.category || 'videos';
        if (itemCat !== selectedCategory) return false;
      }

      // Search match
      if (search.trim()) {
        const query = search.toLowerCase();
        const matchesTitle = item.title?.toLowerCase().includes(query);
        const matchesUrl = item.url.toLowerCase().includes(query);
        const matchesPath = item.output_path?.toLowerCase().includes(query);
        const matchesQuality = item.selected_quality?.toLowerCase().includes(query);
        if (!matchesTitle && !matchesUrl && !matchesPath && !matchesQuality) {
          return false;
        }
      }

      return true;
    });
  }, [history, selectedCategory, search]);

  const categories = [
    {
      key: 'all' as CategoryKey,
      label: 'All Downloads',
      subtitle: 'Complete library',
      icon: Layers,
      count: categoryCounts.all,
      accent: 'gold'
    },
    {
      key: 'clips' as CategoryKey,
      label: 'Clip Cutter',
      subtitle: 'Original & Universal Clips',
      icon: Scissors,
      count: categoryCounts.clips,
      accent: 'amber'
    },
    {
      key: 'audio' as CategoryKey,
      label: 'Audio Downloads',
      subtitle: 'MP3, M4A, WAV, FLAC',
      icon: Music,
      count: categoryCounts.audio,
      accent: 'emerald'
    },
    {
      key: 'videos' as CategoryKey,
      label: 'Full Video Downloads',
      subtitle: 'Analyzer & Studio Video',
      icon: Film,
      count: categoryCounts.videos,
      accent: 'blue'
    }
  ];

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      {/* Action Notification */}
      {actionNotice && (
        <div className="fixed bottom-6 right-6 px-4 py-3 rounded-xl bg-studio-800 border border-gold-500/40 text-xs font-semibold text-white shadow-2xl z-50 flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-gold-400 shrink-0" />
          <span>{actionNotice}</span>
        </div>
      )}

      {/* Main Container: Two-Column Responsive Layout */}
      <div className="flex flex-col lg:flex-row gap-6 items-start">
        {/* Left Side: Category Navigation Panel */}
        <aside className="w-full lg:w-72 shrink-0 space-y-4">
          <div className="glass-panel rounded-2xl p-3.5 border border-studio-800/80 shadow-lg space-y-1.5">
            <div className="px-3 py-2 text-[11px] font-bold uppercase tracking-wider text-studio-400 flex items-center justify-between">
              <span>Categories</span>
              <span className="text-[10px] text-studio-500 font-mono font-normal">
                {history.length} {history.length === 1 ? 'file' : 'files'}
              </span>
            </div>

            <nav className="space-y-1">
              {categories.map((cat) => {
                const Icon = cat.icon;
                const isSelected = selectedCategory === cat.key;

                return (
                  <button
                    key={cat.key}
                    onClick={() => setSelectedCategory(cat.key)}
                    className={`w-full text-left p-3 rounded-xl transition-all flex items-center justify-between group ${
                      isSelected
                        ? 'bg-studio-850 border border-gold-500/40 shadow-md shadow-gold-500/5'
                        : 'hover:bg-studio-900/80 border border-transparent text-studio-400 hover:text-studio-200'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 transition-colors ${
                          isSelected
                            ? 'bg-gold-500/20 text-gold-400 border border-gold-500/30'
                            : 'bg-studio-900 text-studio-400 group-hover:text-studio-200 group-hover:bg-studio-850'
                        }`}
                      >
                        <Icon className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <div
                          className={`text-xs font-bold truncate transition-colors ${
                            isSelected ? 'text-white' : 'text-studio-300 group-hover:text-white'
                          }`}
                        >
                          {cat.label}
                        </div>
                        <div className="text-[10px] text-studio-500 truncate">
                          {cat.subtitle}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0 ml-2">
                      <span
                        className={`text-[11px] font-mono px-2 py-0.5 rounded-full font-semibold transition-colors ${
                          isSelected
                            ? 'bg-gold-500/20 text-gold-300 border border-gold-500/30'
                            : 'bg-studio-900 text-studio-400 group-hover:bg-studio-800'
                        }`}
                      >
                        {cat.count}
                      </span>
                      <ChevronRight
                        className={`w-3.5 h-3.5 transition-transform ${
                          isSelected ? 'text-gold-400 translate-x-0.5' : 'text-studio-600 opacity-0 group-hover:opacity-100'
                        }`}
                      />
                    </div>
                  </button>
                );
              })}
            </nav>
          </div>

          {/* Storage Summary Card */}
          {storage && (
            <div className="glass-panel rounded-2xl p-4 border border-studio-800/80 shadow-md space-y-3">
              <div className="flex items-center justify-between text-xs font-bold text-white">
                <span className="flex items-center gap-2">
                  <HardDrive className="w-4 h-4 text-gold-400" />
                  <span>Storage Quota</span>
                </span>
                <span className="text-[11px] font-mono text-gold-300 font-semibold">
                  {storage.percent_used.toFixed(0)}%
                </span>
              </div>

              <div className="w-full h-2 rounded-full bg-studio-900 overflow-hidden border border-studio-800/60">
                <div
                  className={`h-full transition-all duration-500 rounded-full ${
                    storage.percent_used > 85 ? 'bg-red-500' : 'bg-gradient-to-r from-gold-500 to-amber-500'
                  }`}
                  style={{ width: `${Math.min(100, storage.percent_used)}%` }}
                />
              </div>

              <div className="flex items-center justify-between text-[11px] text-studio-400 font-mono">
                <span>{storage.storage_used_gb.toFixed(2)} GB used</span>
                <span>{storage.storage_limit_gb.toFixed(0)} GB total</span>
              </div>
            </div>
          )}
        </aside>

        {/* Right Side: Header, Filter Bar, and History Grid */}
        <div className="flex-1 min-w-0 w-full space-y-4">
          {/* Top Filter and Search Bar */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 bg-studio-900/60 p-3 rounded-2xl border border-studio-800/80 backdrop-blur-sm">
            <div className="relative flex-1">
              <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-studio-500" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={`Search in ${categories.find((c) => c.key === selectedCategory)?.label}...`}
                className="w-full pl-10 pr-4 py-2 bg-studio-950/80 border border-studio-800/80 rounded-xl text-xs text-white placeholder-studio-500 focus:outline-none focus:ring-1 focus:ring-gold-400 shadow-inner"
              />
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                onClick={onRefresh}
                className="p-2.5 rounded-xl bg-studio-950/80 border border-studio-800/80 text-studio-400 hover:text-gold-300 hover:border-gold-500/40 transition-all"
                title="Refresh history"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Category Banner Title */}
          <div className="flex items-center justify-between px-1">
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-bold text-white">
                {categories.find((c) => c.key === selectedCategory)?.label}
              </h3>
              <span className="text-xs text-studio-400 font-mono">
                ({filteredHistory.length} {filteredHistory.length === 1 ? 'item' : 'items'})
              </span>
            </div>

            {search && (
              <button
                onClick={() => setSearch('')}
                className="text-[11px] text-gold-400 hover:underline"
              >
                Clear search
              </button>
            )}
          </div>

          {/* History List */}
          {filteredHistory.length === 0 ? (
            <div className="rounded-2xl glass-panel p-12 text-center space-y-3 border border-studio-800/80">
              {selectedCategory === 'clips' ? (
                <>
                  <Scissors className="w-10 h-10 text-gold-400/70 mx-auto" />
                  <h4 className="text-sm font-bold text-white">No Clips Found</h4>
                  <p className="text-xs text-studio-400 max-w-md mx-auto leading-relaxed">
                    {search
                      ? 'No clips match your search query.'
                      : 'Clips created in Clip Cutter will appear here with Original and Universal exports.'}
                  </p>
                </>
              ) : selectedCategory === 'audio' ? (
                <>
                  <Music className="w-10 h-10 text-emerald-400/70 mx-auto" />
                  <h4 className="text-sm font-bold text-white">No Audio Downloads Found</h4>
                  <p className="text-xs text-studio-400 max-w-md mx-auto leading-relaxed">
                    {search
                      ? 'No audio files match your search query.'
                      : 'Audio tracks downloaded in MP3, M4A, or WAV formats will appear here.'}
                  </p>
                </>
              ) : selectedCategory === 'videos' ? (
                <>
                  <Film className="w-10 h-10 text-blue-400/70 mx-auto" />
                  <h4 className="text-sm font-bold text-white">No Full Video Downloads Found</h4>
                  <p className="text-xs text-studio-400 max-w-md mx-auto leading-relaxed">
                    {search
                      ? 'No full video downloads match your search query.'
                      : 'Full video downloads from Analyzer & Download will appear here with complete video quality.'}
                  </p>
                </>
              ) : (
                <>
                  <FileCheck className="w-10 h-10 text-studio-500 mx-auto" />
                  <h4 className="text-sm font-bold text-white">No Download History Found</h4>
                  <p className="text-xs text-studio-400 max-w-md mx-auto leading-relaxed">
                    {search
                      ? 'No items match your search filter.'
                      : 'Completed downloads will appear here with filenames, formats, sizes, and instant file shortcuts.'}
                  </p>
                </>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3.5">
              {filteredHistory.map((item) => {
                const filename = getFilename(item.output_path);
                const folder = getFolderPath(item.output_path);
                const isClip = item.category === 'clips';
                const isAudio = item.category === 'audio';
                const driveUpload = latestDriveByDownload[item.id];
                const isDriveUploading = driveUpload && (driveUpload.status === 'queued' || driveUpload.status === 'uploading');
                const isDriveEligible = item.status === 'completed';

                return (
                  <div
                    key={item.id}
                    className="rounded-2xl glass-panel p-4 sm:p-5 border border-studio-800/80 hover:border-gold-500/30 transition-all flex flex-col md:flex-row md:items-center justify-between gap-4 shadow-sm"
                  >
                    {/* Media Info */}
                    <div className="flex items-start gap-4 flex-1 min-w-0">
                      {item.thumbnail ? (
                        <img
                          src={item.thumbnail}
                          alt=""
                          className="w-24 h-14 object-cover rounded-xl bg-studio-900 shrink-0 border border-studio-800 shadow"
                        />
                      ) : (
                        <div className="w-24 h-14 rounded-xl bg-studio-900 border border-studio-800 flex items-center justify-center text-studio-500 shrink-0">
                          {isClip ? (
                            <Scissors className="w-5 h-5 text-gold-400" />
                          ) : isAudio ? (
                            <Music className="w-5 h-5 text-emerald-400" />
                          ) : (
                            <Film className="w-5 h-5 text-blue-400" />
                          )}
                        </div>
                      )}

                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-950/60 border border-emerald-800/80 text-emerald-400">
                            <CheckCircle2 className="w-3 h-3" />
                            <span>Completed</span>
                          </span>

                          {/* Category Badge */}
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold border ${
                              isClip
                                ? 'bg-amber-950/40 border-amber-800/60 text-amber-300'
                                : isAudio
                                ? 'bg-emerald-950/40 border-emerald-800/60 text-emerald-300'
                                : 'bg-blue-950/40 border-blue-800/60 text-blue-300'
                            }`}
                          >
                            {isClip ? (
                              <>
                                <Scissors className="w-3 h-3 text-amber-400" />
                                <span>Clip</span>
                              </>
                            ) : isAudio ? (
                              <>
                                <Music className="w-3 h-3 text-emerald-400" />
                                <span>Audio</span>
                              </>
                            ) : (
                              <>
                                <Film className="w-3 h-3 text-blue-400" />
                                <span>Full Video</span>
                              </>
                            )}
                          </span>

                          {item.file_exists === false && (
                            <span
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold bg-amber-950/60 border border-amber-800/80 text-amber-400"
                              title="Physical file was moved or deleted from disk"
                            >
                              <AlertTriangle className="w-3 h-3" />
                              <span>File missing from disk</span>
                            </span>
                          )}

                          <h4
                            className="text-sm font-bold text-white truncate max-w-md"
                            title={item.title || item.url}
                          >
                            {item.title || item.url}
                          </h4>
                        </div>

                        {filename && (
                          <div
                            className="flex items-center gap-1.5 text-xs text-studio-300 font-mono truncate"
                            title={filename}
                          >
                            <FileText className="w-3.5 h-3.5 text-gold-400 shrink-0" />
                            <span className="truncate">{filename}</span>
                          </div>
                        )}

                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-studio-400">
                          <span className="font-mono px-1.5 py-0.5 rounded bg-studio-900 border border-studio-800 text-studio-300">
                            {item.selected_quality === 'audio'
                              ? item.audio_format.toUpperCase()
                              : `${item.selected_quality}p`}
                          </span>
                          <span className="capitalize px-1.5 py-0.5 rounded bg-studio-900 border border-studio-800 text-studio-300">
                            {item.download_mode} mode
                          </span>
                          <span>•</span>
                          <span className="font-mono font-semibold text-studio-200">
                            {formatFileSize(item.file_size)}
                          </span>
                          <span>•</span>
                          <span>{formatDate(item.completed_at || item.created_at)}</span>
                        </div>

                        {folder && (
                          <div
                            className="text-[11px] text-studio-500 font-mono truncate"
                            title={folder}
                          >
                            Folder: {folder}
                          </div>
                        )}

                        {driveUpload && (
                          <div className="pt-1">
                            {isDriveUploading ? (
                              <div className="p-2.5 rounded-xl bg-studio-950/90 border border-gold-500/30 space-y-1.5 max-w-md">
                                <div className="flex items-center justify-between text-[11px]">
                                  <span className="text-gold-300 font-semibold flex items-center gap-1.5">
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                    Uploading to Drive ({driveUpload.folder_name})
                                  </span>
                                  <div className="flex items-center gap-2 font-mono text-studio-300">
                                    <span className="text-white font-semibold">
                                      {driveUpload.progress_percent.toFixed(1)}%
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => api.cancelGoogleDriveUpload(driveUpload.id).then(onRefresh)}
                                      className="text-red-400 hover:text-red-300"
                                      title="Cancel Google Drive upload"
                                    >
                                      <X className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </div>
                                <div className="w-full h-1.5 rounded-full bg-studio-900 overflow-hidden">
                                  <div
                                    className="h-full bg-gradient-to-r from-gold-500 to-amber-400 transition-all duration-300"
                                    style={{ width: `${Math.min(100, driveUpload.progress_percent)}%` }}
                                  />
                                </div>
                                <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-studio-400">
                                  <span>
                                    {formatFileSize(driveUpload.uploaded_bytes)} / {formatFileSize(driveUpload.file_size)}
                                  </span>
                                  <div className="flex items-center gap-2">
                                    {driveUpload.transfer_state === 'stalled' ? (
                                      <span className="text-amber-300 font-semibold">
                                        Stalled ({Math.round(driveUpload.stalled_seconds || 0)}s)
                                      </span>
                                    ) : (
                                      driveUpload.speed_str && (
                                        <span className="text-gold-300 font-semibold">{driveUpload.speed_str}</span>
                                      )
                                    )}
                                    {driveUpload.transfer_state === 'slow' && (
                                      <span className="text-studio-300">(Slow · active)</span>
                                    )}
                                    {driveUpload.eta_str && (
                                      <span className="text-studio-300">ETA {driveUpload.eta_str}</span>
                                    )}
                                  </div>
                                </div>
                                {driveUpload.transfer_note && (
                                  <div className="text-[10px] text-studio-300 truncate" title={driveUpload.transfer_note}>
                                    {driveUpload.transfer_note}
                                  </div>
                                )}
                                {driveUpload.diagnostics && (
                                  <div className="text-[10px] font-mono text-studio-500 flex flex-wrap gap-x-2.5">
                                    <span>{driveUpload.diagnostics.bottleneck}</span>
                                    <span>Disk {driveUpload.diagnostics.disk_read_mbps} MB/s</span>
                                    <span>ACK {(driveUpload.diagnostics.api_ack_wait_ms / 1000).toFixed(1)}s</span>
                                  </div>
                                )}
                              </div>
                            ) : driveUpload.status === 'completed' ? (
                              <div className="p-2.5 rounded-xl bg-emerald-950/25 border border-emerald-800/50 space-y-1.5 max-w-lg text-[11px]">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="inline-flex flex-wrap items-center gap-1.5 text-emerald-300 font-semibold">
                                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                                    <span>Upload Completed ({driveUpload.folder_name})</span>
                                    {driveUpload.metadata_verified && (
                                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-900/60 border border-emerald-700/50 text-[10px] text-emerald-200">
                                        <ShieldCheck className="w-3 h-3" />
                                        Verified
                                      </span>
                                    )}
                                  </div>
                                  {driveUpload.drive_web_link && (
                                    <a
                                      href={driveUpload.drive_web_link}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-gold-500/15 hover:bg-gold-500/25 border border-gold-500/40 font-bold text-gold-300 transition-colors"
                                    >
                                      <span>Open in Google Drive</span>
                                      <ExternalLink className="w-3 h-3" />
                                    </a>
                                  )}
                                </div>
                                {driveUpload.processing_status === 'processing' && (
                                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-emerald-900/40 text-amber-200/90">
                                    <span className="inline-flex items-center gap-1.5">
                                      <Clock className="w-3 h-3 text-amber-400 shrink-0" />
                                      <span>
                                        Google Drive playback processing is pending — it may need additional time to process video playback.
                                      </span>
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setVerifyingDriveId(driveUpload.id);
                                        api
                                          .verifyGoogleDriveUpload(driveUpload.id)
                                          .then(() => onRefresh())
                                          .catch((e) => showNotice(e.message))
                                          .finally(() => setVerifyingDriveId(null));
                                      }}
                                      disabled={verifyingDriveId === driveUpload.id}
                                      className="inline-flex items-center gap-1 text-[10px] font-semibold text-gold-300 hover:text-gold-200 disabled:opacity-50 cursor-pointer shrink-0"
                                    >
                                      <RotateCcw className={`w-3 h-3 ${verifyingDriveId === driveUpload.id ? 'animate-spin' : ''}`} />
                                      <span>Check Status</span>
                                    </button>
                                  </div>
                                )}
                                {driveUpload.processing_status === 'ready' && (
                                  <div className="text-[10px] text-emerald-300/80 pt-0.5">
                                    Google Drive video playback is ready.
                                  </div>
                                )}
                              </div>
                            ) : driveUpload.status === 'failed' ? (
                              <div className="inline-flex flex-wrap items-center gap-2 px-2.5 py-1 rounded-lg bg-red-950/40 border border-red-800/60 text-[11px] text-red-300">
                                <AlertTriangle className="w-3.5 h-3.5 text-red-400 shrink-0" />
                                <span className="truncate max-w-xs" title={driveUpload.error_message || ''}>
                                  Drive upload failed: {driveUpload.error_message}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => api.retryGoogleDriveUpload(driveUpload.id).then(onRefresh).catch((e) => showNotice(e.message))}
                                  className="font-bold text-gold-300 hover:underline cursor-pointer"
                                >
                                  Retry
                                </button>
                              </div>
                            ) : null}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Action Buttons */}
                    <div className="flex flex-wrap items-center gap-2 shrink-0 self-end md:self-center">
                      <button
                        onClick={() => handleSaveToDevice(item)}
                        disabled={downloadingId === item.id || item.file_exists === false}
                        className={`px-3.5 py-2 rounded-xl border text-xs font-semibold flex items-center gap-1.5 transition-all shadow-sm ${
                          item.file_exists === false
                            ? 'bg-studio-800/40 border-studio-700/40 text-studio-500 cursor-not-allowed opacity-60'
                            : downloadingId === item.id
                            ? 'bg-gold-500/30 border-gold-500/60 text-gold-200 animate-pulse'
                            : 'bg-gold-500/15 hover:bg-gold-500/25 border-gold-500/40 text-gold-300 hover:text-gold-200 cursor-pointer'
                        }`}
                        title={
                          item.file_exists === false
                            ? 'File is no longer available on server'
                            : 'Download file directly to this device'
                        }
                      >
                        <Download
                          className={`w-4 h-4 ${
                            item.file_exists === false ? 'text-studio-500' : 'text-gold-400'
                          }`}
                        />
                        <span>{downloadingId === item.id ? 'Saving...' : 'Save to Device'}</span>
                      </button>

                      {isDriveEligible && (
                        <button
                          onClick={() => setDriveModalItem(item)}
                          disabled={item.file_exists === false}
                          className={`px-3.5 py-2 rounded-xl border text-xs font-semibold flex items-center gap-1.5 transition-all shadow-sm ${
                            item.file_exists === false
                              ? 'bg-studio-800/40 border-studio-700/40 text-studio-500 cursor-not-allowed opacity-60'
                              : isDriveUploading
                              ? 'bg-gold-500/25 border-gold-500/60 text-gold-200 animate-pulse cursor-pointer'
                              : 'bg-studio-900 hover:bg-studio-850 border-gold-500/35 hover:border-gold-500/60 text-gold-300 hover:text-gold-200 cursor-pointer'
                          }`}
                          title={
                            item.file_exists === false
                              ? 'File is no longer available on server'
                              : 'Save this file to Google Drive'
                          }
                        >
                          <GoogleDriveIcon className="w-4 h-4 shrink-0" />
                          <span>
                            {isDriveUploading
                              ? `Uploading ${driveUpload.progress_percent.toFixed(0)}%`
                              : 'Save to Google Drive'}
                          </span>
                        </button>
                      )}

                      <button
                        onClick={() => handleOpenFolder(item.id)}
                        className="px-3.5 py-2 rounded-xl bg-studio-850 hover:bg-studio-800 border border-gold-500/25 hover:border-gold-500/50 text-xs font-semibold text-gold-300 hover:text-gold-200 flex items-center gap-1.5 transition-all shadow-sm hidden sm:flex"
                        title="Reveal file in Windows Explorer (Local Only)"
                      >
                        <FolderOpen className="w-4 h-4 text-gold-400" />
                        <span>Open Folder</span>
                      </button>

                      <button
                        onClick={() => setDeleteConfirmId(item.id)}
                        className="p-2 rounded-xl text-studio-400 hover:text-red-400 hover:bg-red-950/20 transition-colors"
                        title="Remove from history"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>

                    {/* Delete Confirmation Modal */}
                    {deleteConfirmId === item.id && (
                      <div className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 z-50 animate-fadeIn">
                        <div className="max-w-md w-full bg-studio-900 border border-studio-700 rounded-2xl p-6 shadow-2xl space-y-4">
                          <div className="flex items-center gap-3 text-red-400">
                            <AlertTriangle className="w-6 h-6" />
                            <h4 className="font-bold text-white text-base">Remove History Entry?</h4>
                          </div>
                          <p className="text-xs text-studio-300 leading-relaxed">
                            Are you sure you want to remove{' '}
                            <span className="font-semibold text-white">
                              "{item.title || 'this item'}"
                            </span>{' '}
                            from your download history?
                          </p>

                          <label className="flex items-center gap-2.5 p-3 rounded-xl bg-studio-950/80 border border-studio-800 text-xs text-studio-200 cursor-pointer select-none">
                            <input
                              type="checkbox"
                              checked={alsoDeleteFile}
                              onChange={(e) => setAlsoDeleteFile(e.target.checked)}
                              className="rounded border-studio-700 text-red-500 focus:ring-red-400 w-4 h-4"
                            />
                            <span>Also delete the actual media file from disk</span>
                          </label>

                          <div className="flex justify-end gap-2.5 pt-2">
                            <button
                              onClick={() => {
                                setDeleteConfirmId(null);
                                setAlsoDeleteFile(false);
                              }}
                              className="px-4 py-2 rounded-xl text-xs font-semibold text-studio-400 hover:text-white hover:bg-studio-800 transition-colors"
                            >
                              Cancel
                            </button>
                            <button
                              onClick={() => handleDelete(item.id)}
                              className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-xs font-bold text-white shadow-lg shadow-red-600/20 transition-all"
                            >
                              Confirm Remove
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
      {/* Google Drive Upload Modal */}
      {driveModalItem && (
        <GoogleDriveModal
          item={driveModalItem}
          activeUpload={latestDriveByDownload[driveModalItem.id]}
          onClose={() => setDriveModalItem(null)}
          onUploadUpdated={onRefresh}
        />
      )}
    </div>
  );
};
