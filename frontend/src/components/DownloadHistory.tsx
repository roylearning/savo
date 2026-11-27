import React, { useState } from 'react';
import {
  FolderOpen,
  Trash2,
  Search,
  Film,
  Scissors,
  Music,
  FileCheck,
  Calendar,
  HardDrive,
  ExternalLink,
  AlertTriangle,
  RotateCcw,
  CheckCircle2,
  FileText,
  Download
} from 'lucide-react';
import { DownloadItem } from '../types';
import { api } from '../api';

interface DownloadHistoryProps {
  history: DownloadItem[];
  onRefresh: () => void;
}

export const DownloadHistory: React.FC<DownloadHistoryProps> = ({
  history,
  onRefresh
}) => {
  const [search, setSearch] = useState('');
  const [filterMode, setFilterMode] = useState<string>('all');
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [alsoDeleteFile, setAlsoDeleteFile] = useState(false);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const formatFileSize = (bytes: number) => {
    if (!bytes || bytes === 0) return 'Unknown size';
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

  const handleOpenFolder = async (id: string) => {
    try {
      await api.openDownloadFolder(id);
      showNotice('Opened in Windows File Explorer');
    } catch (err: any) {
      showNotice(err.message || 'Could not open folder');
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

  const showNotice = (msg: string) => {
    setActionNotice(msg);
    setTimeout(() => setActionNotice(null), 3000);
  };

  // Only show successfully completed items in completed history list
  const filteredHistory = history.filter((item) => {
    if (item.status !== 'completed') return false;
    const matchesSearch =
      !search ||
      (item.title && item.title.toLowerCase().includes(search.toLowerCase())) ||
      (item.output_path && item.output_path.toLowerCase().includes(search.toLowerCase())) ||
      item.url.toLowerCase().includes(search.toLowerCase());
    const matchesMode = filterMode === 'all' || item.download_mode === filterMode;
    return matchesSearch && matchesMode;
  });

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      {/* Action Notification */}
      {actionNotice && (
        <div className="fixed bottom-6 right-6 px-4 py-3 rounded-xl bg-studio-800 border border-studio-700 text-xs font-semibold text-white shadow-2xl z-50 animate-bounce">
          {actionNotice}
        </div>
      )}

      {/* Top Filter Bar */}
      <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
        <div className="relative w-full sm:w-80">
          <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-studio-500" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search completed library..."
            className="w-full pl-10 pr-4 py-2.5 bg-studio-900 border border-studio-800 rounded-xl text-xs text-white placeholder-studio-500 focus:outline-none focus:ring-1 focus:ring-brand-accent shadow-sm"
          />
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto w-full sm:w-auto">
          <div className="flex bg-studio-900 p-1 rounded-xl border border-studio-800 text-xs">
            {['all', 'original', 'editing', 'audio'].map((mode) => (
              <button
                key={mode}
                onClick={() => setFilterMode(mode)}
                className={`px-3 py-1.5 rounded-lg capitalize transition-all ${
                  filterMode === mode
                    ? 'bg-studio-800 text-white font-semibold shadow-sm'
                    : 'text-studio-400 hover:text-studio-200'
                }`}
              >
                {mode}
              </button>
            ))}
          </div>

          <button
            onClick={onRefresh}
            className="p-2 rounded-xl bg-studio-900 border border-studio-800 text-studio-400 hover:text-white transition-colors"
            title="Refresh history"
          >
            <RotateCcw className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* History List */}
      {filteredHistory.length === 0 ? (
        <div className="rounded-2xl glass-panel p-12 text-center space-y-3">
          <FileCheck className="w-10 h-10 text-studio-600 mx-auto" />
          <h4 className="text-sm font-bold text-white">No Download History Found</h4>
          <p className="text-xs text-studio-500 max-w-sm mx-auto">
            {search ? 'No items match your search filter.' : 'Completed downloads will appear here with final filenames, formats, sizes, and instant file folder shortcuts.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3.5">
          {filteredHistory.map((item) => {
            const filename = getFilename(item.output_path);
            const folder = getFolderPath(item.output_path);

            return (
              <div
                key={item.id}
                className="rounded-xl glass-panel p-5 border border-studio-800/80 hover:border-studio-700/80 transition-all flex flex-col md:flex-row md:items-center justify-between gap-4 shadow-sm"
              >
                {/* Media Info */}
                <div className="flex items-start gap-4 flex-1 min-w-0">
                  {item.thumbnail ? (
                    <img
                      src={item.thumbnail}
                      alt=""
                      className="w-24 h-14 object-cover rounded-lg bg-studio-900 shrink-0 border border-studio-800 shadow"
                    />
                  ) : (
                    <div className="w-24 h-14 rounded-lg bg-studio-900 border border-studio-800 flex items-center justify-center text-studio-500 shrink-0">
                      <Film className="w-5 h-5" />
                    </div>
                  )}

                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex items-center gap-2">
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-950/60 border border-emerald-800/80 text-emerald-400">
                        <CheckCircle2 className="w-3 h-3" />
                        <span>Completed</span>
                      </span>
                      <h4 className="text-sm font-bold text-white truncate" title={item.title || item.url}>
                        {item.title || item.url}
                      </h4>
                    </div>

                    {filename && (
                      <div className="flex items-center gap-1.5 text-xs text-studio-300 font-mono truncate" title={filename}>
                        <FileText className="w-3.5 h-3.5 text-brand-accent shrink-0" />
                        <span className="truncate">{filename}</span>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-studio-400">
                      <span className="font-mono px-1.5 py-0.5 rounded bg-studio-900 border border-studio-800 text-studio-300">
                        {item.selected_quality === 'audio' ? item.audio_format.toUpperCase() : `${item.selected_quality}p`}
                      </span>
                      <span className="capitalize px-1.5 py-0.5 rounded bg-studio-900 border border-studio-800 text-studio-300">
                        {item.download_mode} mode
                      </span>
                      <span>•</span>
                      <span className="font-mono font-semibold text-studio-200">{formatFileSize(item.file_size)}</span>
                      <span>•</span>
                      <span>{formatDate(item.completed_at || item.created_at)}</span>
                    </div>

                    {folder && (
                      <div className="text-[11px] text-studio-500 font-mono truncate" title={folder}>
                        Folder: {folder}
                      </div>
                    )}
                  </div>
                </div>

                {/* Action Buttons */}
                <div className="flex flex-wrap items-center gap-2 shrink-0 self-end md:self-center">
                  <a
                    href={api.getDownloadFileUrl(item.id, item.access_token)}
                    download
                    className="px-3.5 py-2 rounded-xl bg-gold-500/15 hover:bg-gold-500/25 border border-gold-500/40 text-xs font-semibold text-gold-300 hover:text-gold-200 flex items-center gap-1.5 transition-all shadow-sm"
                    title="Download file directly to this device"
                  >
                    <Download className="w-4 h-4 text-gold-400" />
                    <span>Save to Device</span>
                  </a>

                  <button
                    onClick={() => handleOpenFolder(item.id)}
                    className="px-3.5 py-2 rounded-xl bg-studio-800 hover:bg-studio-750 border border-gold-500/25 hover:border-gold-500/50 text-xs font-semibold text-gold-300 hover:text-gold-200 flex items-center gap-1.5 transition-all shadow-sm hidden sm:flex"
                    title="Reveal file in Windows Explorer (Local Only)"
                  >
                    <FolderOpen className="w-4 h-4 text-gold-400" />
                    <span>Open Folder</span>
                  </button>

                  <button
                    onClick={() => setDeleteConfirmId(item.id)}
                    className="p-2 rounded-lg text-studio-400 hover:text-red-400 hover:bg-red-950/20 transition-colors"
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
                        Are you sure you want to remove <span className="font-semibold text-white">"{item.title || 'this item'}"</span> from your download history?
                      </p>

                      <label className="flex items-center gap-2.5 p-3 rounded-xl bg-studio-950/80 border border-studio-800 text-xs text-studio-200 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={alsoDeleteFile}
                          onChange={(e) => setAlsoDeleteFile(e.target.checked)}
                          className="rounded border-studio-700 text-red-500 focus:ring-red-400 w-4 h-4"
                        />
                        <span>Also delete the actual video file from disk</span>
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
  );
};
