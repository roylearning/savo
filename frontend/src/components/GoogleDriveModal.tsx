import React, { useState, useEffect, useCallback } from 'react';
import {
  X,
  Folder,
  FolderPlus,
  ChevronRight,
  CheckCircle2,
  AlertCircle,
  Loader2,
  ExternalLink,
  LogOut,
  RefreshCw,
  HardDrive,
  ShieldCheck,
  KeyRound,
  Copy,
  Check,
  Clock
} from 'lucide-react';
import {
  DownloadItem,
  GoogleDriveStatus,
  GoogleDriveFolder,
  GoogleDriveBreadcrumb,
  GoogleDriveUploadItem
} from '../types';
import { api } from '../api';

export const GoogleDriveIcon: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => (
  <svg viewBox="0 0 87.3 78" className={className} aria-hidden="true">
    <path
      d="m6.6 66.85 3.85 6.65c.8 1.4 1.95 2.5 3.3 3.3l13.75-23.8h-27.5c0 1.55.4 3.1 1.2 4.5z"
      fill="#0066da"
    />
    <path
      d="m43.65 25-13.75-23.8c-1.35.8-2.5 1.9-3.3 3.3l-25.4 44a9.06 9.06 0 0 0 -1.2 4.5h27.5z"
      fill="#00ac47"
    />
    <path
      d="m73.55 76.8c1.35-.8 2.5-1.9 3.3-3.3l1.6-2.75 7.65-13.25c.8-1.4 1.2-2.95 1.2-4.5h-27.502l5.852 11.5z"
      fill="#ea4335"
    />
    <path
      d="m43.65 25 13.75-23.8c-1.35-.8-2.9-1.2-4.5-1.2h-18.5c-1.6 0-3.15.45-4.5 1.2z"
      fill="#00832d"
    />
    <path
      d="m59.8 53h-32.3l-13.75 23.8c1.35.8 2.9 1.2 4.5 1.2h50.8c1.6 0 3.15-.45 4.5-1.2z"
      fill="#2684fc"
    />
    <path
      d="m73.4 26.5-12.7-22c-.8-1.4-1.95-2.5-3.3-3.3l-13.75 23.8 16.15 28h27.45c0-1.55-.4-3.1-1.2-4.5z"
      fill="#ffba00"
    />
  </svg>
);

interface GoogleDriveModalProps {
  item: DownloadItem;
  activeUpload?: GoogleDriveUploadItem;
  onClose: () => void;
  onUploadUpdated: () => void;
}

export const GoogleDriveModal: React.FC<GoogleDriveModalProps> = ({
  item,
  activeUpload,
  onClose,
  onUploadUpdated
}) => {
  const [status, setStatus] = useState<GoogleDriveStatus | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Client setup & update form state
  const [editingCredentials, setEditingCredentials] = useState(false);
  const [clientIdInput, setClientIdInput] = useState('');
  const [clientSecretInput, setClientSecretInput] = useState('');
  const [savingClient, setSavingClient] = useState(false);
  const [configSuccess, setConfigSuccess] = useState<string | null>(null);
  const [copiedRedirect, setCopiedRedirect] = useState(false);

  // OAuth popup state
  const [connecting, setConnecting] = useState(false);

  // Folder browser state (keyed strictly by Drive folder IDs)
  const [browseParentId, setBrowseParentId] = useState<string>('root');
  const [breadcrumbs, setBreadcrumbs] = useState<GoogleDriveBreadcrumb[]>([{ id: 'root', name: 'My Drive' }]);
  const [folders, setFolders] = useState<GoogleDriveFolder[]>([]);
  const [loadingFolders, setLoadingFolders] = useState(false);
  const [selectedFolder, setSelectedFolder] = useState<{ id: string; name: string }>({
    id: 'root',
    name: 'My Drive'
  });

  // New folder creation
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [submittingFolder, setSubmittingFolder] = useState(false);

  // Duplicate check & upload trigger
  const [checkingDup, setCheckingDup] = useState(false);
  const [duplicatePrompt, setDuplicatePrompt] = useState<{
    filename: string;
    existingLink?: string;
  } | null>(null);
  const [submittingUpload, setSubmittingUpload] = useState(false);

  const filename = (() => {
    if (!item.output_path) return `${item.title || 'download'}.mp4`;
    const parts = item.output_path.split(/[/\\]/);
    return parts[parts.length - 1] || `${item.title || 'download'}.mp4`;
  })();

  const formatBytes = (bytes?: number | null) => {
    if (!bytes || bytes <= 0) return '0 MB';
    const mb = bytes / (1024 * 1024);
    if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`;
    if (mb < 0.1) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${mb.toFixed(1)} MB`;
  };

  const loadFolders = useCallback(async (parentId: string) => {
    setLoadingFolders(true);
    setError(null);
    try {
      const res = await api.listGoogleDriveFolders(parentId);
      setBrowseParentId(res.parent_id);
      setBreadcrumbs(res.breadcrumbs);
      setFolders(res.folders);
    } catch (err: any) {
      setError(err.message || 'Failed to browse Google Drive folders.');
      if (err.message?.toLowerCase().includes('reconnect') || err.message?.toLowerCase().includes('expired')) {
        setStatus((prev) => (prev ? { ...prev, connected: false } : prev));
      }
    } finally {
      setLoadingFolders(false);
    }
  }, []);

  const refreshStatus = useCallback(async () => {
    setLoadingStatus(true);
    setError(null);
    try {
      const st = await api.getGoogleDriveStatus();
      setStatus(st);
      if (st.connected) {
        const lastId = st.last_folder_id || 'root';
        const lastName = st.last_folder_name || 'My Drive';
        setSelectedFolder({ id: lastId, name: lastName });
        await loadFolders('root');
      }
    } catch (err: any) {
      setError(err.message || 'Unable to check Google Drive status.');
    } finally {
      setLoadingStatus(false);
    }
  }, [loadFolders]);

  useEffect(() => {
    refreshStatus();
  }, [refreshStatus]);

  useEffect(() => {
    const onMsg = (evt: MessageEvent) => {
      if (evt.data && evt.data.type === 'savo_gdrive_oauth') {
        setConnecting(false);
        if (evt.data.success) {
          refreshStatus();
        } else if (evt.data.error) {
          setError(evt.data.error);
        }
      }
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, [refreshStatus]);

  const handleSaveClientConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    const cid = clientIdInput.trim();
    const csec = clientSecretInput.trim();
    if (!cid || !csec) {
      setError('Enter both Google Client ID and Google Client Secret.');
      return;
    }
    if (/\s/.test(cid) || /\s/.test(csec)) {
      setError('Google Client ID and Client Secret must not contain spaces.');
      return;
    }
    if (cid.length < 20 || !cid.endsWith('.apps.googleusercontent.com')) {
      setError('Invalid Google Client ID format. Expected "<id>.apps.googleusercontent.com".');
      return;
    }
    if (csec.length < 8 || csec === cid) {
      setError('Invalid Google Client Secret format.');
      return;
    }

    setSavingClient(true);
    setError(null);
    setConfigSuccess(null);
    try {
      const res = await api.configureGoogleDriveClient({
        client_id: cid,
        client_secret: csec
      });
      setClientIdInput('');
      setClientSecretInput('');
      setEditingCredentials(false);
      await refreshStatus();
      setConfigSuccess(
        `OAuth credentials saved securely via Windows DPAPI (${res.client_id_masked}). Click Connect Google Drive to authorize.`
      );
    } catch (err: any) {
      setError(err.message || 'Failed to save Google OAuth configuration.');
    } finally {
      setSavingClient(false);
    }
  };

  const handleConnect = async () => {
    setConnecting(true);
    setError(null);
    try {
      const { auth_url } = await api.startGoogleDriveOAuth();
      const popup = window.open(auth_url, 'savo_gdrive_oauth', 'width=540,height=680,menubar=no,toolbar=no');
      if (!popup) {
        setConnecting(false);
        setError('Popup blocked by browser. Allow popups for this site and click Connect Google Drive again.');
        return;
      }
      const pollClose = setInterval(async () => {
        if (popup.closed) {
          clearInterval(pollClose);
          setConnecting(false);
          await refreshStatus();
        }
      }, 600);
    } catch (err: any) {
      setConnecting(false);
      setError(err.message || 'Could not start Google OAuth connection.');
    }
  };

  const handleDisconnect = async () => {
    setError(null);
    try {
      await api.disconnectGoogleDrive();
      await refreshStatus();
    } catch (err: any) {
      setError(err.message || 'Failed to disconnect Google Drive.');
    }
  };

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newFolderName.trim();
    if (!clean) return;
    setSubmittingFolder(true);
    setError(null);
    try {
      const created = await api.createGoogleDriveFolder(clean, browseParentId);
      setNewFolderName('');
      setCreatingFolder(false);
      setSelectedFolder({ id: created.id, name: created.name });
      await loadFolders(browseParentId);
    } catch (err: any) {
      setError(err.message || 'Could not create Google Drive folder.');
    } finally {
      setSubmittingFolder(false);
    }
  };

  const [chunkSizeMb, setChunkSizeMb] = useState<number | null>(null);

  const beginUpload = async (conflictMode: 'keep_both' | 'overwrite' | 'rename' = 'keep_both') => {
    setSubmittingUpload(true);
    setDuplicatePrompt(null);
    setError(null);
    try {
      await api.startGoogleDriveUpload({
        download_id: item.id,
        folder_id: selectedFolder.id,
        folder_name: selectedFolder.name,
        conflict_mode: conflictMode,
        chunk_size_mb: chunkSizeMb
      });
      onUploadUpdated();
    } catch (err: any) {
      setError(err.message || 'Failed to start upload.');
    } finally {
      setSubmittingUpload(false);
    }
  };

  const handleConfirmUpload = async () => {
    setCheckingDup(true);
    setError(null);
    try {
      const dup = await api.checkGoogleDriveDuplicate(item.id, selectedFolder.id);
      if (dup.exists) {
        setDuplicatePrompt({
          filename: dup.filename,
          existingLink: dup.existing_file?.webViewLink
        });
        return;
      }
      await beginUpload('keep_both');
    } catch (err: any) {
      setError(err.message || 'Pre-upload validation failed.');
    } finally {
      setCheckingDup(false);
    }
  };

  const handleCancelUpload = async () => {
    if (!activeUpload) return;
    try {
      await api.cancelGoogleDriveUpload(activeUpload.id);
      onUploadUpdated();
    } catch (err: any) {
      setError(err.message || 'Could not cancel upload.');
    }
  };

  const [verifyingUpload, setVerifyingUpload] = useState(false);

  const handleVerifyUpload = async () => {
    if (!activeUpload) return;
    setVerifyingUpload(true);
    setError(null);
    try {
      await api.verifyGoogleDriveUpload(activeUpload.id);
      onUploadUpdated();
    } catch (err: any) {
      setError(err.message || 'Could not refresh Google Drive status.');
    } finally {
      setVerifyingUpload(false);
    }
  };

  const handleRetryUpload = async () => {
    if (!activeUpload) return;
    setError(null);
    try {
      await api.retryGoogleDriveUpload(activeUpload.id);
      onUploadUpdated();
    } catch (err: any) {
      setError(err.message || 'Could not retry upload.');
    }
  };

  const redirectUri = (() => {
    const origin = window.location.origin.startsWith('http://localhost:')
      ? 'http://127.0.0.1:' + window.location.origin.slice('http://localhost:'.length)
      : window.location.origin;
    return `${origin}/api/google-drive/oauth/callback`;
  })();
  const isUploading = activeUpload && (activeUpload.status === 'queued' || activeUpload.status === 'uploading');

  return (
    <div className="fixed inset-0 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 z-50 animate-fadeIn">
      <div className="max-w-xl w-full bg-studio-900 border border-gold-500/35 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-6 py-4 bg-studio-950/90 border-b border-studio-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-studio-900 border border-gold-500/30 flex items-center justify-center">
              <GoogleDriveIcon className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-white">Save to Google Drive</h3>
              <p className="text-[11px] text-studio-400">Upload selected media safely with resumable transfer</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-studio-400 hover:text-white hover:bg-studio-800 transition-colors"
            title="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-4 overflow-y-auto">
          {/* Selected File Summary */}
          <div className="p-3.5 rounded-xl bg-studio-950/80 border border-studio-800 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[10px] uppercase tracking-wider font-bold text-gold-400">Selected Local File</div>
              <div className="text-xs font-mono text-white truncate mt-0.5" title={filename}>
                {filename}
              </div>
            </div>
            <div className="text-xs font-mono font-semibold text-studio-300 shrink-0 px-2.5 py-1 rounded-lg bg-studio-900 border border-studio-800">
              {formatBytes(item.file_size)}
            </div>
          </div>

          {error && (
            <div className="p-3 rounded-xl bg-red-950/50 border border-red-800/60 text-xs text-red-200 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {configSuccess && (
            <div className="p-3 rounded-xl bg-emerald-950/50 border border-emerald-700/60 text-xs text-emerald-200 flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <span>{configSuccess}</span>
            </div>
          )}

          {/* Active / Recent Upload Progress Card */}
          {activeUpload && (
            <div className="p-4 rounded-xl bg-studio-950/90 border border-gold-500/30 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs font-bold text-white truncate">{activeUpload.filename}</div>
                  <div className="text-[11px] text-studio-400">
                    Destination: <span className="text-gold-300">{activeUpload.folder_name}</span>
                  </div>
                </div>
                {activeUpload.status === 'completed' ? (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-950/70 text-emerald-300 border border-emerald-700/60 shrink-0">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Upload Completed
                  </span>
                ) : activeUpload.status === 'failed' ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-red-950/70 text-red-300 border border-red-700/60">
                    Failed
                  </span>
                ) : activeUpload.status === 'cancelled' ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-studio-800 text-studio-300">
                    Cancelled
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-xs font-mono font-bold text-gold-300">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    {activeUpload.progress_percent.toFixed(0)}%
                  </span>
                )}
              </div>

              {(isUploading || activeUpload.status === 'completed') && (
                <>
                  <div className="w-full h-2 rounded-full bg-studio-900 overflow-hidden border border-studio-800">
                    <div
                      className={`h-full transition-all duration-300 ${
                        activeUpload.status === 'completed'
                          ? 'bg-emerald-500'
                          : 'bg-gradient-to-r from-gold-500 to-amber-400'
                      }`}
                      style={{ width: `${Math.min(100, activeUpload.progress_percent)}%` }}
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-studio-400">
                    <span>
                      {formatBytes(activeUpload.uploaded_bytes)} / {formatBytes(activeUpload.file_size)}
                    </span>
                    <div className="flex items-center gap-2.5">
                      {activeUpload.status === 'uploading' && activeUpload.speed_str && (
                        <span className="text-gold-300 font-semibold">{activeUpload.speed_str}</span>
                      )}
                      {activeUpload.status === 'uploading' && activeUpload.eta_str && (
                        <span className="text-studio-300">ETA {activeUpload.eta_str}</span>
                      )}
                      {activeUpload.chunk_size_bytes && (
                        <span className="text-studio-500">
                          {Math.round(activeUpload.chunk_size_bytes / (1024 * 1024))}MB chunk
                        </span>
                      )}
                      <span className="text-white font-semibold">{activeUpload.progress_percent.toFixed(1)}%</span>
                    </div>
                  </div>
                  {isUploading && activeUpload.transfer_state === 'stalled' && (
                    <div className="flex items-center gap-1.5 text-[11px] px-2.5 py-1.5 rounded-lg bg-amber-950/60 border border-amber-700/60 text-amber-200">
                      <AlertCircle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                      <span>
                        {activeUpload.transfer_note ||
                          `Network inactive (${Math.round(activeUpload.stalled_seconds || 0)}s) — waiting for response / auto-resuming...`}
                      </span>
                    </div>
                  )}
                  {isUploading && activeUpload.transfer_state === 'slow' && (
                    <div className="flex items-center gap-1.5 text-[11px] px-2.5 py-1 rounded-lg bg-studio-900/70 border border-studio-800 text-studio-300">
                      <Clock className="w-3.5 h-3.5 text-gold-400 shrink-0" />
                      <span>
                        {activeUpload.transfer_note || 'Slow uplink — upload is actively transferring'}
                      </span>
                    </div>
                  )}
                  {isUploading && activeUpload.transfer_state === 'active' && activeUpload.transfer_note && (
                    <div className="flex items-center gap-1.5 text-[11px] px-2.5 py-1 rounded-lg bg-studio-900/70 border border-studio-800 text-studio-300">
                      <Loader2 className="w-3.5 h-3.5 text-gold-400 animate-spin shrink-0" />
                      <span>{activeUpload.transfer_note}</span>
                    </div>
                  )}
                  {activeUpload.diagnostics && (
                    <div className="px-2.5 py-1.5 rounded-lg bg-studio-900/50 border border-studio-800/80 text-[10px] font-mono text-studio-400 flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span>
                        Path: <strong className="text-studio-200">{activeUpload.diagnostics.bottleneck}</strong>
                      </span>
                      <span>Disk: {activeUpload.diagnostics.disk_read_mbps} MB/s</span>
                      <span>Wire: {activeUpload.diagnostics.wire_mbps} MB/s</span>
                      <span>API ACK: {(activeUpload.diagnostics.api_ack_wait_ms / 1000).toFixed(1)}s</span>
                      {activeUpload.diagnostics.resume_count > 0 && (
                        <span className="text-amber-300">Resumes: {activeUpload.diagnostics.resume_count}</span>
                      )}
                    </div>
                  )}
                </>
              )}

              {activeUpload.status === 'completed' && (
                <div className="p-2.5 rounded-lg bg-studio-900/70 border border-studio-800 space-y-1.5 text-[11px]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-emerald-300 font-semibold">
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      {activeUpload.metadata_verified
                        ? 'Google Drive File Metadata Verified'
                        : 'File Saved on Google Drive'}
                    </span>
                    {activeUpload.processing_status === 'processing' ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-950/70 border border-amber-700/60 text-amber-300 font-semibold">
                        <Clock className="w-3 h-3" />
                        Playback Processing: Pending
                      </span>
                    ) : activeUpload.processing_status === 'ready' ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-950/60 border border-emerald-700/50 text-emerald-300 font-semibold">
                        <CheckCircle2 className="w-3 h-3" />
                        Playback Ready
                      </span>
                    ) : null}
                  </div>
                  {activeUpload.processing_status === 'processing' && (
                    <p className="text-amber-200/90 leading-relaxed">
                      Upload completed successfully. Google Drive may need additional time to process video playback before it plays in browser.
                    </p>
                  )}
                </div>
              )}

              {activeUpload.error_message && activeUpload.status !== 'completed' && (
                <p className="text-[11px] text-red-300">{activeUpload.error_message}</p>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                {isUploading && (
                  <button
                    type="button"
                    onClick={handleCancelUpload}
                    className="px-3 py-1.5 rounded-lg bg-red-950/60 hover:bg-red-900/70 border border-red-800/60 text-xs font-semibold text-red-200 cursor-pointer"
                  >
                    Cancel Upload
                  </button>
                )}
                {(activeUpload.status === 'failed' || activeUpload.status === 'cancelled') && (
                  <button
                    type="button"
                    onClick={handleRetryUpload}
                    className="px-3 py-1.5 rounded-lg bg-gold-500 hover:bg-gold-400 text-xs font-bold text-charcoal-950 flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Retry Upload</span>
                  </button>
                )}
                {activeUpload.status === 'completed' && activeUpload.processing_status === 'processing' && (
                  <button
                    type="button"
                    onClick={handleVerifyUpload}
                    disabled={verifyingUpload}
                    className="px-3 py-1.5 rounded-lg bg-studio-800 hover:bg-studio-700 border border-studio-700 text-xs font-semibold text-studio-200 flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${verifyingUpload ? 'animate-spin' : ''}`} />
                    <span>Check Playback Status</span>
                  </button>
                )}
                {activeUpload.status === 'completed' && activeUpload.drive_web_link && (
                  <a
                    href={activeUpload.drive_web_link}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3.5 py-1.5 rounded-lg bg-gold-500/20 hover:bg-gold-500/30 border border-gold-500/50 text-xs font-bold text-gold-300 flex items-center gap-1.5"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Open in Google Drive</span>
                  </a>
                )}
              </div>
            </div>
          )}

          {loadingStatus ? (
            <div className="py-10 flex flex-col items-center justify-center gap-2 text-xs text-studio-400">
              <Loader2 className="w-6 h-6 text-gold-400 animate-spin" />
              <span>Checking Google Drive connection...</span>
            </div>
          ) : !status?.client_configured || editingCredentials ? (
            /* Google OAuth Client Setup / Update View */
            <form onSubmit={handleSaveClientConfig} className="space-y-4 p-4 rounded-xl bg-studio-950/70 border border-studio-800">
              <div className="flex items-start justify-between gap-2.5">
                <div className="flex items-start gap-2.5">
                  <KeyRound className="w-5 h-5 text-gold-400 shrink-0 mt-0.5" />
                  <div className="space-y-1 text-xs">
                    <h4 className="font-bold text-white">
                      {status?.client_configured ? 'Update Google OAuth Credentials' : 'Configure Your Google Cloud OAuth App'}
                    </h4>
                    <p className="text-studio-400 leading-relaxed">
                      {status?.client_configured
                        ? 'Replace your saved Google Web OAuth Client ID and Client Secret. Stored encrypted via Windows DPAPI on your machine.'
                        : 'SAVO never embeds hardcoded Google API secrets. Provide an OAuth 2.0 Client ID & Secret from Google Cloud Console (stored encrypted via Windows DPAPI on your machine).'}
                    </p>
                  </div>
                </div>
                {status?.client_configured && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingCredentials(false);
                      setClientIdInput('');
                      setClientSecretInput('');
                      setError(null);
                    }}
                    className="px-2.5 py-1 rounded-lg text-[11px] font-semibold text-studio-400 hover:text-white hover:bg-studio-800 shrink-0 cursor-pointer"
                  >
                    Cancel
                  </button>
                )}
              </div>

              <div className="p-3 rounded-lg bg-studio-900 border border-studio-800 space-y-1.5 text-[11px] text-studio-300">
                <div className="font-semibold text-gold-300">Authorized Redirect URI to add in Google Cloud:</div>
                <div className="flex items-center justify-between gap-2 font-mono bg-studio-950 px-2.5 py-1.5 rounded border border-studio-800">
                  <span className="truncate">{redirectUri}</span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(redirectUri);
                      setCopiedRedirect(true);
                      setTimeout(() => setCopiedRedirect(false), 1800);
                    }}
                    className="text-gold-400 hover:text-gold-300 shrink-0"
                  >
                    {copiedRedirect ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>

              <div className="space-y-2.5">
                <div>
                  <label htmlFor="gdrive-client-id" className="block text-[11px] font-semibold text-studio-300 mb-1">
                    Google Client ID
                  </label>
                  <input
                    id="gdrive-client-id"
                    type="text"
                    autoComplete="off"
                    value={clientIdInput}
                    onChange={(e) => setClientIdInput(e.target.value)}
                    placeholder="xxxx.apps.googleusercontent.com"
                    className="w-full px-3 py-2 bg-studio-900 border border-studio-700 rounded-xl text-xs text-white focus:outline-none focus:ring-1 focus:ring-gold-400"
                  />
                </div>
                <div>
                  <label htmlFor="gdrive-client-secret" className="block text-[11px] font-semibold text-studio-300 mb-1">
                    Google Client Secret
                  </label>
                  <input
                    id="gdrive-client-secret"
                    type="password"
                    autoComplete="new-password"
                    value={clientSecretInput}
                    onChange={(e) => setClientSecretInput(e.target.value)}
                    placeholder="GOCSPX-..."
                    className="w-full px-3 py-2 bg-studio-900 border border-studio-700 rounded-xl text-xs text-white focus:outline-none focus:ring-1 focus:ring-gold-400"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={savingClient}
                className="w-full py-2.5 rounded-xl bg-gradient-to-r from-gold-500 to-gold-600 hover:from-gold-400 hover:to-gold-500 text-charcoal-950 font-bold text-xs flex items-center justify-center gap-2 cursor-pointer"
              >
                {savingClient ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />}
                <span>Save Configuration</span>
              </button>
            </form>
          ) : !status.connected ? (
            /* Connect Google Drive Account View */
            <div className="p-5 rounded-xl bg-studio-950/70 border border-studio-800 space-y-4 text-center">
              <div className="w-12 h-12 rounded-2xl bg-studio-900 border border-gold-500/30 flex items-center justify-center mx-auto">
                <GoogleDriveIcon className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <h4 className="text-sm font-bold text-white">Connect Your Google Drive</h4>
                <p className="text-xs text-studio-400 max-w-md mx-auto leading-relaxed">
                  Authenticate via Google’s official OAuth screen. SAVO requests only the minimum scopes needed to browse folders and upload your chosen media files.
                </p>
                {status.client_id_masked && (
                  <p className="text-[11px] text-studio-400 font-mono pt-1">
                    Configured Client: <span className="text-gold-300">{status.client_id_masked}</span>
                  </p>
                )}
              </div>
              <div className="text-[11px] text-studio-400 bg-studio-900/70 p-2.5 rounded-xl border border-studio-800 text-left space-y-1">
                <div className="font-semibold text-gold-300 flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>Minimum API Permissions:</span>
                </div>
                <div className="font-mono text-[10px] text-studio-300">
                  • drive.file (upload files & create folders created by SAVO)
                  <br />• drive.metadata.readonly (browse existing Drive folders only)
                </div>
              </div>
              <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={handleConnect}
                  disabled={connecting}
                  className="px-6 py-2.5 rounded-xl bg-gradient-to-r from-gold-500 to-gold-600 hover:from-gold-400 hover:to-gold-500 text-charcoal-950 font-bold text-xs shadow-lg shadow-gold-500/20 inline-flex items-center gap-2 cursor-pointer"
                >
                  {connecting ? <Loader2 className="w-4 h-4 animate-spin" /> : <GoogleDriveIcon className="w-4 h-4" />}
                  <span>{connecting ? 'Waiting for Google Sign-In...' : 'Connect Google Drive'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setConfigSuccess(null);
                    setEditingCredentials(true);
                  }}
                  className="px-4 py-2.5 rounded-xl bg-studio-900 hover:bg-studio-800 border border-studio-700 hover:border-gold-500/40 text-xs font-semibold text-studio-200 hover:text-gold-300 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  <KeyRound className="w-3.5 h-3.5 text-gold-400" />
                  <span>Update Google OAuth Credentials</span>
                </button>
              </div>
            </div>
          ) : (
            /* Connected: Account Banner + Destination Folder Browser */
            <div className="space-y-4">
              <div className="px-3.5 py-2.5 rounded-xl bg-emerald-950/30 border border-emerald-800/50 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs min-w-0">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span className="text-studio-300 truncate">
                    Connected as <strong className="text-white">{status.google_email || 'Google Account'}</strong>
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setError(null);
                      setConfigSuccess(null);
                      setEditingCredentials(true);
                    }}
                    className="px-2.5 py-1 rounded-lg bg-studio-900 hover:bg-studio-800 border border-studio-700 hover:border-gold-500/40 text-[11px] font-semibold text-studio-300 hover:text-gold-300 flex items-center gap-1 cursor-pointer"
                  >
                    <KeyRound className="w-3 h-3 text-gold-400" />
                    <span>Update Google OAuth Credentials</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleDisconnect}
                    className="px-2.5 py-1 rounded-lg bg-studio-900 hover:bg-red-950/60 border border-studio-700 hover:border-red-800/60 text-[11px] font-semibold text-studio-300 hover:text-red-300 flex items-center gap-1 cursor-pointer"
                  >
                    <LogOut className="w-3 h-3" />
                    <span>Disconnect</span>
                  </button>
                </div>
              </div>

              {/* Destination Folder Browser */}
              <div className="rounded-xl bg-studio-950/80 border border-studio-800 p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-white flex items-center gap-1.5">
                    <HardDrive className="w-3.5 h-3.5 text-gold-400" />
                    <span>Choose Destination Folder</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setCreatingFolder((v) => !v)}
                    className="px-2.5 py-1 rounded-lg bg-studio-900 hover:bg-studio-800 border border-gold-500/30 text-[11px] font-semibold text-gold-300 flex items-center gap-1 cursor-pointer"
                  >
                    <FolderPlus className="w-3.5 h-3.5" />
                    <span>New Folder</span>
                  </button>
                </div>

                {/* Breadcrumbs */}
                <div className="flex items-center flex-wrap gap-1 text-[11px] text-studio-400">
                  {breadcrumbs.map((bc, idx) => (
                    <React.Fragment key={bc.id}>
                      {idx > 0 && <ChevronRight className="w-3 h-3 text-studio-600" />}
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedFolder({ id: bc.id, name: bc.name });
                          loadFolders(bc.id);
                        }}
                        className={`px-2 py-0.5 rounded hover:bg-studio-800 transition-colors cursor-pointer ${
                          browseParentId === bc.id ? 'text-gold-300 font-bold' : 'text-studio-300'
                        }`}
                      >
                        {bc.name}
                      </button>
                    </React.Fragment>
                  ))}
                </div>

                {/* New Folder Input */}
                {creatingFolder && (
                  <form onSubmit={handleCreateFolder} className="flex items-center gap-2">
                    <input
                      type="text"
                      value={newFolderName}
                      onChange={(e) => setNewFolderName(e.target.value)}
                      placeholder="New folder name..."
                      className="flex-1 px-3 py-1.5 bg-studio-900 border border-studio-700 rounded-lg text-xs text-white focus:outline-none focus:ring-1 focus:ring-gold-400"
                    />
                    <button
                      type="submit"
                      disabled={submittingFolder || !newFolderName.trim()}
                      className="px-3 py-1.5 rounded-lg bg-gold-500 hover:bg-gold-400 text-charcoal-950 font-bold text-xs disabled:opacity-50 cursor-pointer"
                    >
                      {submittingFolder ? 'Creating...' : 'Create'}
                    </button>
                  </form>
                )}

                {/* Quick Root My Drive Option */}
                <button
                  type="button"
                  onClick={() => setSelectedFolder({ id: 'root', name: 'My Drive' })}
                  className={`w-full px-3 py-2 rounded-lg border text-left text-xs flex items-center justify-between transition-colors cursor-pointer ${
                    selectedFolder.id === 'root'
                      ? 'bg-gold-500/15 border-gold-500/50 text-gold-200 font-semibold'
                      : 'bg-studio-900/60 border-studio-800 text-studio-300 hover:border-studio-700'
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <HardDrive className="w-3.5 h-3.5 text-gold-400" />
                    <span>My Drive (Root)</span>
                  </span>
                  {selectedFolder.id === 'root' && <span className="text-[10px] font-bold text-gold-300">SELECTED</span>}
                </button>

                {/* Folder List */}
                <div className="max-h-48 overflow-y-auto space-y-1 pr-1">
                  {loadingFolders ? (
                    <div className="py-6 text-center text-xs text-studio-400 flex items-center justify-center gap-2">
                      <Loader2 className="w-4 h-4 animate-spin text-gold-400" />
                      <span>Loading folders...</span>
                    </div>
                  ) : folders.length === 0 ? (
                    <div className="py-4 text-center text-[11px] text-studio-500">
                      No subfolders here. You can upload to the current folder or create a new folder.
                    </div>
                  ) : (
                    folders.map((folder) => {
                      const isSel = selectedFolder.id === folder.id;
                      return (
                        <div
                          key={folder.id}
                          className={`flex items-center justify-between px-3 py-2 rounded-lg border transition-colors ${
                            isSel
                              ? 'bg-gold-500/15 border-gold-500/50'
                              : 'bg-studio-900/50 border-studio-800/80 hover:border-studio-700'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => setSelectedFolder({ id: folder.id, name: folder.name })}
                            onDoubleClick={() => {
                              setSelectedFolder({ id: folder.id, name: folder.name });
                              loadFolders(folder.id);
                            }}
                            className="flex-1 text-left flex items-center gap-2 text-xs text-white min-w-0 cursor-pointer"
                          >
                            <Folder className={`w-4 h-4 shrink-0 ${isSel ? 'text-gold-400' : 'text-studio-400'}`} />
                            <span className="truncate">{folder.name}</span>
                            {isSel && (
                              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-gold-500/20 text-gold-300 shrink-0">
                                Selected
                              </span>
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedFolder({ id: folder.id, name: folder.name });
                              loadFolders(folder.id);
                            }}
                            className="px-2 py-1 rounded text-[11px] text-studio-400 hover:text-gold-300 hover:bg-studio-800 flex items-center gap-0.5 shrink-0 cursor-pointer"
                            title="Open subfolders"
                          >
                            <span>Open</span>
                            <ChevronRight className="w-3 h-3" />
                          </button>
                        </div>
                      );
                    })
                  )}
                </div>

                {/* Selected Destination & Chunk Size Readout */}
                <div className="pt-2 border-t border-studio-800 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-studio-400">Selected Destination:</span>
                    <span className="font-semibold text-gold-300 truncate max-w-[60%]">{selectedFolder.name}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="gdrive-chunk-size" className="text-studio-400">
                      Upload Chunk Size:
                    </label>
                    <select
                      id="gdrive-chunk-size"
                      value={chunkSizeMb ?? ''}
                      onChange={(e) => setChunkSizeMb(e.target.value ? Number(e.target.value) : null)}
                      disabled={Boolean(isUploading)}
                      className="px-2.5 py-1 rounded-lg bg-studio-900 border border-studio-700 text-studio-200 text-[11px] font-mono focus:outline-none focus:border-gold-500 disabled:opacity-50"
                    >
                      <option value="">Auto (Adaptive 4-32 MB)</option>
                      <option value="4">4 MB (Low memory)</option>
                      <option value="8">8 MB (Balanced)</option>
                      <option value="16">16 MB (Fast)</option>
                      <option value="32">32 MB (High speed)</option>
                      <option value="64">64 MB (Max throughput)</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* Duplicate Filename Prompt */}
              {duplicatePrompt && (
                <div className="p-3.5 rounded-xl bg-amber-950/40 border border-amber-700/60 space-y-2.5 text-xs">
                  <div className="font-bold text-amber-200">
                    "{duplicatePrompt.filename}" already exists in "{selectedFolder.name}"
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => beginUpload('keep_both')}
                      className="px-3 py-1.5 rounded-lg bg-gold-500 hover:bg-gold-400 text-charcoal-950 font-bold text-[11px] cursor-pointer"
                    >
                      Keep Both (Preserve Name)
                    </button>
                    <button
                      type="button"
                      onClick={() => beginUpload('overwrite')}
                      className="px-3 py-1.5 rounded-lg bg-studio-800 hover:bg-studio-700 text-white border border-studio-600 font-semibold text-[11px] cursor-pointer"
                    >
                      Replace Existing
                    </button>
                    <button
                      type="button"
                      onClick={() => beginUpload('rename')}
                      className="px-3 py-1.5 rounded-lg bg-studio-800 hover:bg-studio-700 text-studio-200 border border-studio-700 font-semibold text-[11px] cursor-pointer"
                    >
                      Rename Copy
                    </button>
                    <button
                      type="button"
                      onClick={() => setDuplicatePrompt(null)}
                      className="px-3 py-1.5 rounded-lg text-studio-400 hover:text-white text-[11px] cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer Confirm Upload Button */}
        {status?.connected && (
          <div className="px-6 py-4 bg-studio-950/90 border-t border-studio-800 flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs font-semibold text-studio-400 hover:text-white hover:bg-studio-800 cursor-pointer"
            >
              Close
            </button>
            <button
              type="button"
              onClick={handleConfirmUpload}
              disabled={Boolean(isUploading) || checkingDup || submittingUpload || item.file_exists === false}
              className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-gold-500 to-gold-600 hover:from-gold-400 hover:to-gold-500 text-charcoal-950 font-bold text-xs shadow-lg shadow-gold-500/20 flex items-center gap-2 disabled:opacity-50 cursor-pointer"
            >
              {checkingDup || submittingUpload ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Starting Upload...</span>
                </>
              ) : isUploading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Uploading ({activeUpload?.progress_percent.toFixed(0)}%)...</span>
                </>
              ) : (
                <>
                  <GoogleDriveIcon className="w-4 h-4" />
                  <span>Upload to "{selectedFolder.name}"</span>
                </>
              )}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
