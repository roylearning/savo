import { useCallback, useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  ArrowLeft,
  Check,
  ChevronRight,
  CloudUpload,
  ExternalLink,
  Folder,
  FolderOpen,
  Loader2,
  LogOut,
  RefreshCw,
  RotateCcw,
} from 'lucide-react';
import type { DriveItem } from '../types/savo';
import {
  savoApi,
  type BackendDriveStatus,
  type BackendDriveUpload,
} from '../services/savoApi';
import { formatFileSize } from '../utils/mediaParser';
import {
  LIQUID_CONTENT_TRANSITION,
  LiquidSegmentedControl,
} from './LiquidSegmentedControl';

export interface SelectedDriveFolder {
  id: string;
  name: string;
  path?: string;
}

interface DriveSectionProps {
  items: DriveItem[];
  driveStatus?: BackendDriveStatus | null;
  driveUploads?: BackendDriveUpload[];
  reduceMotion?: boolean;
  pendingSyncCount: number;
  autoSync: boolean;
  selectedFolder?: SelectedDriveFolder | null;
  onChangeSelectedFolder?: (folder: SelectedDriveFolder | null) => void;
  onToggleAutoSync: () => void;
  onSyncPending: () => void;
  onConnectDrive?: () => void;
  onDisconnectDrive?: () => void;
  onRetryUpload?: (uploadId: string) => void;
  isSyncing: boolean;
}

const FOLDER_OPTIONS: Array<{
  value: 'All' | DriveItem['folder'];
  label: string;
  icon: React.ReactNode;
}> = [
  { value: 'All', label: 'All', icon: <Folder className="h-3.5 w-3.5" /> },
  {
    value: '4K Masters',
    label: '4K Masters',
    icon: <Folder className="h-3.5 w-3.5" />,
  },
  {
    value: 'Audio Stems',
    label: 'Audio Stems',
    icon: <Folder className="h-3.5 w-3.5" />,
  },
  {
    value: 'Trimmed Clips',
    label: 'Trimmed Clips',
    icon: <Folder className="h-3.5 w-3.5" />,
  },
];

function classifyFolderBucket(
  upload: BackendDriveUpload,
  linkedItem?: DriveItem,
): DriveItem['folder'] {
  if (linkedItem) return linkedItem.folder;
  const raw = (upload.folder_name || '').toLowerCase();
  const ext = (upload.filename.split('.').pop() || '').toUpperCase();
  if (raw.includes('audio') || ['MP3', 'M4A', 'WAV', 'FLAC'].includes(ext)) {
    return 'Audio Stems';
  }
  if (raw.includes('clip') || upload.filename.includes('[clip-')) {
    return 'Trimmed Clips';
  }
  return '4K Masters';
}

export function DriveSection({
  items,
  driveStatus = null,
  driveUploads = [],
  reduceMotion = false,
  pendingSyncCount,
  autoSync,
  selectedFolder = null,
  onChangeSelectedFolder,
  onToggleAutoSync,
  onSyncPending,
  onConnectDrive,
  onDisconnectDrive,
  onRetryUpload,
  isSyncing,
}: DriveSectionProps) {
  const [activeFolder, setActiveFolder] = useState<'All' | DriveItem['folder']>('All');

  // Dynamic Google Drive folders fetched live from backend API
  const [rootFolders, setRootFolders] = useState<Array<{ id: string; name: string }>>([]);
  const [rootLoading, setRootLoading] = useState(false);

  // Nested folder browser state
  const [browserOpen, setBrowserOpen] = useState(false);
  const [browserParentId, setBrowserParentId] = useState('root');
  const [browserBreadcrumbs, setBrowserBreadcrumbs] = useState<Array<{ id: string; name: string }>>([
    { id: 'root', name: 'My Drive' },
  ]);
  const [browserFolders, setBrowserFolders] = useState<Array<{ id: string; name: string }>>([]);
  const [browserLoading, setBrowserLoading] = useState(false);
  const [browserError, setBrowserError] = useState<string | null>(null);

  const isConnected = Boolean(driveStatus?.connected && !driveStatus?.needs_reconnect);
  const needsReconnect = Boolean(driveStatus?.connected && driveStatus?.needs_reconnect);
  const clientConfigured = Boolean(driveStatus?.client_configured);

  const loadRootFolders = useCallback(async () => {
    if (!isConnected) {
      setRootFolders([]);
      return;
    }
    setRootLoading(true);
    try {
      const res = await savoApi.listGoogleDriveFolders('root');
      setRootFolders(res.folders.map((f) => ({ id: f.id, name: f.name })));
    } catch {
      // Leave previous list intact
    } finally {
      setRootLoading(false);
    }
  }, [isConnected]);

  const loadBrowserFolder = useCallback(async (parentId: string) => {
    setBrowserLoading(true);
    setBrowserError(null);
    try {
      const res = await savoApi.listGoogleDriveFolders(parentId);
      setBrowserParentId(res.parent_id || parentId);
      setBrowserBreadcrumbs(
        res.breadcrumbs && res.breadcrumbs.length > 0
          ? res.breadcrumbs
          : [{ id: 'root', name: 'My Drive' }],
      );
      setBrowserFolders(res.folders.map((f) => ({ id: f.id, name: f.name })));
      if (parentId === 'root') {
        setRootFolders(res.folders.map((f) => ({ id: f.id, name: f.name })));
      }
    } catch (err) {
      setBrowserError(err instanceof Error ? err.message : 'Failed to load Google Drive folders.');
    } finally {
      setBrowserLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isConnected) {
      void loadRootFolders();
    } else {
      setRootFolders([]);
      setBrowserOpen(false);
    }
  }, [isConnected, loadRootFolders]);

  const openBrowser = () => {
    if (!isConnected) return;
    setBrowserOpen(true);
    void loadBrowserFolder('root');
  };

  const handleGoBack = () => {
    if (browserBreadcrumbs.length <= 1) return;
    const parent = browserBreadcrumbs[browserBreadcrumbs.length - 2];
    void loadBrowserFolder(parent.id);
  };

  const handleSelectCurrentFolder = () => {
    const current = browserBreadcrumbs[browserBreadcrumbs.length - 1] ?? {
      id: 'root',
      name: 'My Drive',
    };
    const pathLabel = browserBreadcrumbs.map((b) => b.name).join(' / ');
    onChangeSelectedFolder?.({ id: current.id, name: current.name, path: pathLabel });
    setBrowserOpen(false);
  };

  const handleDropdownChange = (val: string) => {
    if (val === '__auto__') {
      onChangeSelectedFolder?.(null);
      setBrowserOpen(false);
      return;
    }
    if (val === '__browse__') {
      openBrowser();
      return;
    }
    const found = rootFolders.find((f) => f.id === val);
    if (found) {
      onChangeSelectedFolder?.({ id: found.id, name: found.name, path: `My Drive / ${found.name}` });
      setBrowserOpen(false);
    } else if (selectedFolder && selectedFolder.id === val) {
      onChangeSelectedFolder?.(selectedFolder);
    }
  };

  const itemsById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  const rows = useMemo(() => {
    if (driveUploads.length === 0) return [];
    const mapped = driveUploads.map((u) => {
      const linked = itemsById.get(u.id);
      const bucket = classifyFolderBucket(u, linked);
      const displayFolder = u.folder_name || bucket;
      const ext = (u.filename.split('.').pop() || '').toUpperCase() || linked?.format || 'FILE';
      const sizeMB = Number(
        (((u.file_size ?? u.uploaded_bytes ?? 0) as number) / (1024 * 1024)).toFixed(1),
      );
      return {
        upload: u,
        bucket,
        displayFolder,
        ext,
        sizeMB,
        thumbnail: linked?.thumbnail,
        modifiedAt: linked?.modifiedAt || 'Recently',
      };
    });
    return activeFolder === 'All'
      ? mapped
      : mapped.filter(
          (r) => r.bucket === activeFolder || r.displayFolder === activeFolder,
        );
  }, [driveUploads, itemsById, activeFolder]);

  const completedCount = useMemo(
    () => driveUploads.filter((u) => u.status === 'completed').length,
    [driveUploads],
  );

  // Use real Google Drive storage quota when available; fall back to uploaded total
  const uploadedTotalMB = useMemo(
    () => items.reduce((acc, item) => acc + item.sizeMB, 0),
    [items],
  );
  const quotaLimitBytes = driveStatus?.storage_quota?.limit_bytes ?? null;
  const quotaUsageBytes = driveStatus?.storage_quota?.usage_bytes ?? null;
  const hasRealQuota =
    isConnected &&
    typeof quotaLimitBytes === 'number' &&
    quotaLimitBytes > 0 &&
    typeof quotaUsageBytes === 'number';

  const usedMB = hasRealQuota ? quotaUsageBytes / (1024 * 1024) : uploadedTotalMB;
  const quotaMB = hasRealQuota ? quotaLimitBytes / (1024 * 1024) : 15 * 1024;
  const availableMB = hasRealQuota ? Math.max(0, quotaMB - usedMB) : null;
  const usedPercent = Math.min(100, Math.max(usedMB > 0 ? 2 : 0, Math.round((usedMB / quotaMB) * 100)));

  const statusLine = isConnected
    ? `Connected · ${driveStatus?.google_email || 'Google Drive'}`
    : needsReconnect
      ? `Token expired · Reconnect ${driveStatus?.google_email || 'Google Drive'}`
      : clientConfigured
        ? 'No live account connected'
        : 'OAuth not configured · No live account';

  // Detect duplicate top-level names (like two "Google AI Studio" folders) so dropdown stays unambiguous
  const nameCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const f of rootFolders) counts.set(f.name, (counts.get(f.name) ?? 0) + 1);
    return counts;
  }, [rootFolders]);

  const selectedInRoot = selectedFolder
    ? rootFolders.some((f) => f.id === selectedFolder.id)
    : false;

  return (
    <section
      aria-label="Google Drive"
      className="mx-auto w-full max-w-[1440px] px-4 pb-12 pt-6 sm:px-8 lg:px-12"
    >
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
        className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between"
      >
        <div>
          <h1
            className="font-display text-2xl font-semibold tracking-tight sm:text-3xl"
            style={{ color: 'var(--savo-ink)' }}
          >
            Google Drive
          </h1>
          <p className="mt-1 text-xs sm:text-sm" style={{ color: 'var(--savo-ink-muted)' }}>
            {isConnected
              ? `${driveStatus?.google_name || driveStatus?.google_email} · ${completedCount} uploaded`
              : needsReconnect
                ? 'Authorization expired — reconnect to resume uploads'
                : 'Connect your Google account for cloud backups'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {!isConnected ? (
            <button
              type="button"
              onClick={onConnectDrive}
              className="savo-btn-primary inline-flex min-h-[42px] shrink-0 items-center justify-center gap-2 rounded-2xl px-5 text-sm font-semibold whitespace-nowrap"
            >
              <CloudUpload className="h-4 w-4" />
              <span>{needsReconnect ? 'Reconnect Google Drive' : 'Connect Google Drive'}</span>
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={onSyncPending}
                disabled={isSyncing || pendingSyncCount === 0}
                className="savo-btn-primary inline-flex min-h-[42px] shrink-0 items-center justify-center gap-2 rounded-2xl px-5 text-sm font-semibold whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-55"
              >
                {isSyncing ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Syncing...</span>
                  </>
                ) : pendingSyncCount === 0 ? (
                  <>
                    <Check className="h-4 w-4" />
                    <span>Synced</span>
                  </>
                ) : (
                  <>
                    <CloudUpload className="h-4 w-4" />
                    <span>Sync {pendingSyncCount}</span>
                  </>
                )}
              </button>
              {onDisconnectDrive && (
                <button
                  type="button"
                  onClick={onDisconnectDrive}
                  aria-label="Disconnect Google Drive"
                  className="savo-btn-glass inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-2xl px-4 text-xs font-medium whitespace-nowrap"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span>Disconnect</span>
                </button>
              )}
            </>
          )}
        </div>
      </motion.div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="savo-glass savo-lg-track flex flex-col justify-between gap-6 rounded-[28px] p-6 lg:col-span-4">
          <div className="space-y-4">
            <div>
              <h2
                className="font-display text-lg font-semibold"
                style={{ color: 'var(--savo-ink)' }}
              >
                Storage
              </h2>
              <p
                className="mt-1 font-mono text-xs tabular-nums"
                style={{ color: 'var(--savo-ink-muted)' }}
              >
                {hasRealQuota
                  ? `${formatFileSize(usedMB)} / ${formatFileSize(quotaMB)}`
                  : `${formatFileSize(usedMB)} uploaded${isConnected ? ' · Quota unavailable' : ''}`}
              </p>
              {availableMB !== null && (
                <p className="mt-0.5 text-xs tabular-nums" style={{ color: 'var(--savo-ink-muted)' }}>
                  {formatFileSize(availableMB)} available
                </p>
              )}
            </div>

            <div className="savo-glass-well h-2.5 w-full overflow-hidden rounded-full">
              <div
                className="savo-glass-bar h-full rounded-full transition-all duration-500"
                style={{ width: `${usedPercent}%`, background: 'var(--savo-btn-primary-bg)' }}
              />
            </div>

            <div className="pt-4" style={{ borderTop: '1px solid var(--savo-divider)' }}>
              <div className="flex items-center justify-between gap-4">
                <div>
                  <p className="text-sm font-medium" style={{ color: 'var(--savo-ink)' }}>
                    Auto-backup
                  </p>
                  <p className="text-xs" style={{ color: 'var(--savo-ink-muted)' }}>
                    Upload new downloads &amp; clips
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={autoSync}
                  aria-label="Toggle auto-backup downloads"
                  onClick={onToggleAutoSync}
                  className="savo-glass-switch relative flex h-7 w-12 shrink-0 items-center rounded-full px-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--savo-accent)]"
                >
                  <span
                    className={`savo-glass-switch-knob block h-5 w-5 rounded-full transition-transform ${
                      autoSync ? 'translate-x-5' : 'translate-x-0.5'
                    }`}
                  />
                </button>
              </div>
            </div>

            {onChangeSelectedFolder && (
              <div className="space-y-2 pt-3" style={{ borderTop: '1px solid var(--savo-divider)' }}>
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="drive-dest-folder"
                    className="text-xs font-medium"
                    style={{ color: 'var(--savo-ink-muted)' }}
                  >
                    Destination folder
                  </label>
                  {isConnected && (
                    <button
                      type="button"
                      onClick={() => void loadRootFolders()}
                      disabled={rootLoading}
                      aria-label="Refresh Google Drive folders"
                      title="Refresh folders"
                      className="inline-flex h-5 w-5 items-center justify-center rounded-md transition hover:bg-white/10 disabled:opacity-40"
                      style={{ color: 'var(--savo-ink-muted)' }}
                    >
                      <RefreshCw className={`h-3 w-3 ${rootLoading ? 'animate-spin' : ''}`} />
                    </button>
                  )}
                </div>

                <select
                  id="drive-dest-folder"
                  value={selectedFolder ? selectedFolder.id : '__auto__'}
                  onChange={(e) => handleDropdownChange(e.target.value)}
                  className="savo-glass-well w-full rounded-xl px-3 py-2 text-xs font-medium focus:outline-none focus:ring-1 focus:ring-[var(--savo-accent)]/50"
                  style={{ color: 'var(--savo-ink)' }}
                >
                  <option value="__auto__">Auto by file type</option>
                  {isConnected && (
                    <option value="__browse__">Browse Google Drive…</option>
                  )}
                  {selectedFolder && !selectedInRoot && (
                    <option value={selectedFolder.id}>
                      {selectedFolder.path || selectedFolder.name}
                    </option>
                  )}
                  {rootFolders.map((folder) => {
                    const dup = (nameCounts.get(folder.name) ?? 0) > 1;
                    const label = dup
                      ? `${folder.name} (${folder.id.slice(0, 6)})`
                      : folder.name;
                    return (
                      <option key={folder.id} value={folder.id}>
                        {label}
                      </option>
                    );
                  })}
                </select>

                {/* Compact nested Google Drive folder browser */}
                {browserOpen && isConnected && (
                  <div
                    className="savo-glass-well space-y-2 rounded-2xl p-3"
                    style={{ border: '1px solid var(--savo-divider)' }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={handleGoBack}
                        disabled={browserBreadcrumbs.length <= 1 || browserLoading}
                        aria-label="Go to parent folder"
                        className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs transition hover:bg-white/10 disabled:opacity-35"
                        style={{ color: 'var(--savo-ink-secondary)' }}
                      >
                        <ArrowLeft className="h-3 w-3" />
                        <span>Back</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void loadBrowserFolder(browserParentId)}
                        disabled={browserLoading}
                        aria-label="Refresh current folder"
                        className="inline-flex h-6 w-6 items-center justify-center rounded-lg transition hover:bg-white/10 disabled:opacity-40"
                        style={{ color: 'var(--savo-ink-muted)' }}
                      >
                        <RefreshCw className={`h-3 w-3 ${browserLoading ? 'animate-spin' : ''}`} />
                      </button>
                    </div>

                    <p
                      className="truncate text-[11px] font-medium"
                      style={{ color: 'var(--savo-accent)' }}
                      title={browserBreadcrumbs.map((b) => b.name).join(' / ')}
                    >
                      {browserBreadcrumbs.map((b) => b.name).join(' › ')}
                    </p>

                    <div className="max-h-44 overflow-y-auto rounded-xl">
                      {browserLoading ? (
                        <div
                          className="flex items-center justify-center gap-2 py-6 text-xs"
                          style={{ color: 'var(--savo-ink-muted)' }}
                        >
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          <span>Loading folders…</span>
                        </div>
                      ) : browserError ? (
                        <div className="space-y-2 py-4 text-center text-xs text-rose-400">
                          <p>{browserError}</p>
                          <button
                            type="button"
                            onClick={() => void loadBrowserFolder(browserParentId)}
                            className="savo-btn-glass rounded-lg px-2.5 py-1 text-[11px]"
                          >
                            Retry
                          </button>
                        </div>
                      ) : browserFolders.length === 0 ? (
                        <p
                          className="py-5 text-center text-xs"
                          style={{ color: 'var(--savo-ink-muted)' }}
                        >
                          No subfolders here
                        </p>
                      ) : (
                        browserFolders.map((f) => (
                          <button
                            key={f.id}
                            type="button"
                            onClick={() => void loadBrowserFolder(f.id)}
                            className="savo-glass-row flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition hover:bg-white/10"
                            style={{ color: 'var(--savo-ink)' }}
                          >
                            <span className="flex min-w-0 items-center gap-2">
                              <FolderOpen
                                className="h-3.5 w-3.5 shrink-0"
                                style={{ color: 'var(--savo-accent)' }}
                              />
                              <span className="truncate">{f.name}</span>
                            </span>
                            <ChevronRight
                              className="h-3 w-3 shrink-0"
                              style={{ color: 'var(--savo-ink-muted)' }}
                            />
                          </button>
                        ))
                      )}
                    </div>

                    <div className="flex items-center justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => setBrowserOpen(false)}
                        className="savo-btn-glass rounded-xl px-3 py-1.5 text-[11px] font-medium"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={handleSelectCurrentFolder}
                        className="savo-btn-primary rounded-xl px-3 py-1.5 text-[11px] font-semibold"
                      >
                        Select folder
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          <p
            className={`text-xs ${isConnected ? 'text-emerald-400' : needsReconnect ? 'text-amber-300' : ''}`}
            style={!isConnected && !needsReconnect ? { color: 'var(--savo-ink-muted)' } : undefined}
          >
            {statusLine}
          </p>
        </div>

        <div className="savo-glass savo-lg-track overflow-hidden rounded-[28px] lg:col-span-8">
          <div className="p-5" style={{ borderBottom: '1px solid var(--savo-divider)' }}>
            <LiquidSegmentedControl
              layoutId="drive-folder"
              options={FOLDER_OPTIONS}
              value={activeFolder}
              onChange={setActiveFolder}
              ariaLabel="Filter Drive folders"
              role="tablist"
              reduceMotion={reduceMotion}
              accentSelected
            />
          </div>

          <motion.div
            key={`${activeFolder}-${rows.length === 0 ? 'empty' : 'rows'}`}
            initial={reduceMotion ? { opacity: 0.9 } : { opacity: 0.45, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={reduceMotion ? { duration: 0.01 } : LIQUID_CONTENT_TRANSITION}
          >
            {rows.length === 0 ? (
              <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
                <p className="text-sm font-medium" style={{ color: 'var(--savo-ink)' }}>
                  No uploads in {activeFolder === 'All' ? 'Google Drive' : activeFolder}
                </p>
                <p className="mt-1 text-xs" style={{ color: 'var(--savo-ink-muted)' }}>
                  Use the cloud upload button in History to back up individual files.
                </p>
              </div>
            ) : (
              rows.map(({ upload, displayFolder, ext, sizeMB, thumbnail, modifiedAt }, idx) => {
                const isUploading = upload.status === 'uploading' || upload.status === 'queued';
                const isFailed = upload.status === 'failed' || upload.status === 'cancelled';
                const pct = Math.max(0, Math.min(100, Math.round(upload.progress_percent ?? 0)));

                return (
                  <div
                    key={upload.id}
                    className="savo-glass-row flex flex-col gap-3 px-6 py-4 sm:flex-row sm:items-center sm:justify-between"
                    style={idx > 0 ? { borderTop: '1px solid var(--savo-divider)' } : undefined}
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-4">
                      {thumbnail && (
                        <img
                          src={thumbnail}
                          alt=""
                          aria-hidden="true"
                          referrerPolicy="no-referrer"
                          className="savo-media-frame h-12 w-20 shrink-0 rounded-xl object-cover"
                        />
                      )}
                      <div className="min-w-0 flex-1">
                        <p
                          className="truncate font-mono text-xs font-medium sm:text-sm"
                          style={{ color: 'var(--savo-ink)' }}
                        >
                          {upload.filename}
                        </p>
                        <p className="mt-1 text-xs" style={{ color: 'var(--savo-ink-muted)' }}>
                          {displayFolder} · {ext} · {modifiedAt}
                          {isUploading && upload.speed_str ? ` · ${upload.speed_str}` : ''}
                          {isUploading && upload.eta_str && upload.eta_str !== '--:--'
                            ? ` · ETA ${upload.eta_str}`
                            : ''}
                          {isFailed ? (
                            <span className="text-rose-400">
                              {' '}
                              · {upload.error_message ? upload.error_message.slice(0, 60) : 'Failed'}
                            </span>
                          ) : null}
                        </p>
                        {isUploading && (
                          <div className="savo-glass-well mt-2 h-1.5 w-full max-w-xs overflow-hidden rounded-full">
                            <div
                              className="savo-glass-bar h-full rounded-full transition-all duration-300"
                              style={{ width: `${pct}%`, background: 'var(--savo-btn-primary-bg)' }}
                            />
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2 self-end sm:self-center">
                      <span
                        className="font-mono text-xs tabular-nums"
                        style={{ color: 'var(--savo-ink-secondary)' }}
                      >
                        {isUploading ? `${pct}%` : formatFileSize(sizeMB)}
                      </span>
                      {upload.status === 'completed' && upload.web_view_link && (
                        <a
                          href={upload.web_view_link}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`Open ${upload.filename} in Google Drive`}
                          className="savo-icon-glass inline-flex h-8 w-8 items-center justify-center rounded-xl"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      )}
                      {isFailed && onRetryUpload && (
                        <button
                          type="button"
                          onClick={() => onRetryUpload(upload.id)}
                          aria-label={`Retry upload for ${upload.filename}`}
                          className="savo-icon-glass inline-flex h-8 w-8 items-center justify-center rounded-xl !text-rose-400"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </motion.div>
        </div>
      </div>
    </section>
  );
}
