import { useCallback, useEffect, useRef, useState } from 'react';
import {
  resolveWsUrl,
  savoApi,
  type BackendDownloadItem,
  type BackendDriveStatus,
  type BackendDriveUpload,
  type BackendSystemStatus,
} from '../services/savoApi';

export interface ActiveDownloadProgress {
  id: string | null;
  status: 'idle' | 'downloading' | 'complete';
  stage?: string;
  progress: number;
  label: string;
}

interface WsEnvelope {
  type?: string;
  event?: string;
  data?: Record<string, unknown>;
}

function formatStageLabel(stage?: string, message?: string, speed?: string, eta?: string): string {
  const s = (stage ?? '').toLowerCase();
  const speedPart = speed && speed.trim() && speed !== 'done' ? ` · ${speed.trim()}` : '';
  const etaPart = eta && eta.trim() && eta !== '00:00' ? ` · ETA ${eta.trim()}` : '';

  switch (s) {
    case 'request_received':
    case 'queued':
      return 'Queued';
    case 'preparing':
      return 'Preparing download...';
    case 'downloading_audio':
      return `Downloading audio${speedPart}${etaPart}`;
    case 'downloading_video':
    case 'downloading':
      return `Downloading${speedPart}${etaPart}`;
    case 'cutting':
      return `Cutting clip${speedPart}${etaPart}`;
    case 'merging':
      return 'Merging video & audio...';
    case 'processing':
    case 'transcoding':
      return 'Processing with FFmpeg...';
    case 'saving':
      return 'Verifying & saving...';
    case 'verified':
    case 'completed':
      return 'Saved to History';
    default:
      if (message && message.trim()) return message.trim().slice(0, 64);
      return 'Processing...';
  }
}

export function useSavoBackend(callbacks?: {
  enabled?: boolean;
  onDownloadCompleted?: (item: Record<string, unknown>) => void;
  onDownloadFailed?: (message: string) => void;
  onDownloadCancelled?: (id: string | null) => void;
  onDriveCompleted?: (upload: Record<string, unknown>) => void;
  onDriveFailed?: (message: string) => void;
}) {
  const enabled = callbacks?.enabled ?? true;
  const [backendOnline, setBackendOnline] = useState(false);
  const [wsConnected, setWsConnected] = useState(false);
  const [historyItems, setHistoryItems] = useState<BackendDownloadItem[]>([]);
  const [queueItems, setQueueItems] = useState<BackendDownloadItem[]>([]);
  const [driveStatus, setDriveStatus] = useState<BackendDriveStatus | null>(null);
  const [driveUploads, setDriveUploads] = useState<BackendDriveUpload[]>([]);
  const [systemStatus, setSystemStatus] = useState<BackendSystemStatus | null>(null);
  const [activeDownload, setActiveDownload] = useState<ActiveDownloadProgress>({
    id: null,
    status: 'idle',
    stage: 'idle',
    progress: 0,
    label: '',
  });

  const callbacksRef = useRef(callbacks);
  callbacksRef.current = callbacks;

  const activeDownloadIdRef = useRef<string | null>(null);
  activeDownloadIdRef.current = activeDownload.id;

  const refreshHistory = useCallback(async () => {
    try {
      const items = await savoApi.getHistory(100, 0);
      setHistoryItems(items);
      setBackendOnline(true);
      return items;
    } catch {
      return null;
    }
  }, []);

  const refreshQueue = useCallback(async () => {
    try {
      const items = await savoApi.getQueue();
      setQueueItems(items);
      setBackendOnline(true);
      return items;
    } catch {
      return null;
    }
  }, []);

  const refreshDrive = useCallback(async () => {
    try {
      const [status, uploads] = await Promise.all([
        savoApi.getGoogleDriveStatus(),
        savoApi.listGoogleDriveUploads(100),
      ]);
      setDriveStatus(status);
      setDriveUploads(uploads);
      setBackendOnline(true);
    } catch {
      // Ignore transient errors
    }
  }, []);

  const refreshAll = useCallback(async () => {
    try {
      await savoApi.health();
      setBackendOnline(true);
      await Promise.all([refreshHistory(), refreshQueue(), refreshDrive()]);
      savoApi
        .getSystemStatus()
        .then(setSystemStatus)
        .catch(() => {});
    } catch {
      setBackendOnline(false);
    }
  }, [refreshHistory, refreshQueue, refreshDrive]);

  // Initial load (skipped and cleared until authenticated in public mode)
  useEffect(() => {
    if (!enabled) {
      setHistoryItems([]);
      setQueueItems([]);
      setDriveStatus(null);
      setDriveUploads([]);
      setSystemStatus(null);
      return;
    }
    void refreshAll();
  }, [enabled, refreshAll]);

  // Helper to sync activeDownload against authoritative backend record (WS reconnect / polling safety net)
  const syncActiveDownloadFromBackend = useCallback(async () => {
    const targetId = activeDownloadIdRef.current;
    if (!targetId) return;
    try {
      const [qItems, hItems] = await Promise.all([
        savoApi.getQueue(),
        savoApi.getHistory(30, 0),
      ]);
      setQueueItems(qItems);
      setHistoryItems(hItems);
      setBackendOnline(true);

      const inQueue = qItems.find((i) => i.id === targetId);
      if (inQueue) {
        const pct = Math.max(0, Math.min(100, Math.round(inQueue.progress_percent ?? 0)));
        const stage = inQueue.stage || inQueue.status;
        setActiveDownload({
          id: targetId,
          status: 'downloading',
          stage,
          progress: pct,
          label: formatStageLabel(stage, undefined, inQueue.speed, inQueue.eta),
        });
        return;
      }

      const inHist = hItems.find((i) => i.id === targetId);
      if (!inHist) return;

      if (inHist.status === 'completed') {
        setActiveDownload({
          id: targetId,
          status: 'complete',
          stage: 'completed',
          progress: 100,
          label: 'Saved to History',
        });
        callbacksRef.current?.onDownloadCompleted?.(inHist as unknown as Record<string, unknown>);
      } else if (inHist.status === 'failed') {
        const errMsg = inHist.error_message || 'Download failed.';
        setActiveDownload({ id: null, status: 'idle', stage: 'failed', progress: 0, label: '' });
        callbacksRef.current?.onDownloadFailed?.(errMsg);
      } else if (inHist.status === 'cancelled') {
        setActiveDownload({ id: null, status: 'idle', stage: 'cancelled', progress: 0, label: '' });
        callbacksRef.current?.onDownloadCancelled?.(targetId);
      }
    } catch {
      // Ignore transient errors
    }
  }, []);

  // WebSocket live connection with automatic reconnection
  useEffect(() => {
    if (!enabled) {
      setWsConnected(false);
      return;
    }
    let closed = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let attempt = 0;

    const connect = () => {
      if (closed) return;
      const url = resolveWsUrl('/api/ws');
      try {
        ws = new WebSocket(url);
      } catch {
        scheduleReconnect();
        return;
      }

      ws.onopen = () => {
        attempt = 0;
        setWsConnected(true);
        setBackendOnline(true);
        void refreshQueue();
        void refreshHistory();
        if (activeDownloadIdRef.current) {
          void syncActiveDownloadFromBackend();
        }
      };

      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(String(evt.data)) as WsEnvelope;
          // Backend queue_manager broadcasts `{ type: event_type, data }`
          const ev = msg.type ?? msg.event ?? '';
          const data = msg.data ?? {};
          const id = typeof data.id === 'string' ? data.id : null;
          const activeId = activeDownloadIdRef.current;

          if (ev === 'download_queued' || ev === 'download_status') {
            void refreshQueue();
            if (id && (!activeId || activeId === id)) {
              setActiveDownload((prev) => ({
                id,
                status: 'downloading',
                stage: 'queued',
                progress: activeId === id ? prev.progress : 0,
                label: 'Queued',
              }));
            }
          } else if (ev === 'download_stage') {
            if (!id || (activeId && activeId !== id)) {
              void refreshQueue();
              return;
            }
            const stageName = typeof data.stage === 'string' ? data.stage : 'preparing';
            const logObj =
              data.log && typeof data.log === 'object'
                ? (data.log as Record<string, unknown>)
                : null;
            const logMsg =
              typeof logObj?.message === 'string'
                ? logObj.message
                : typeof data.message === 'string'
                  ? data.message
                  : undefined;
            setActiveDownload((prev) => ({
              id,
              status: 'downloading',
              stage: stageName,
              progress: prev.id === id ? prev.progress : 0,
              label: formatStageLabel(stageName, logMsg),
            }));
          } else if (ev === 'download_progress') {
            if (!id || (activeId && activeId !== id)) return;
            const rawPct = typeof data.progress_percent === 'number' ? data.progress_percent : 0;
            const pct = Math.max(0, Math.min(100, Math.round(rawPct)));
            const speed = typeof data.speed === 'string' ? data.speed : undefined;
            const eta = typeof data.eta === 'string' ? data.eta : undefined;
            setActiveDownload((prev) => ({
              id,
              status: 'downloading',
              stage:
                prev.stage === 'downloading_audio' || prev.stage === 'cutting'
                  ? prev.stage
                  : 'downloading',
              progress: pct,
              label: formatStageLabel(
                prev.stage === 'downloading_audio' || prev.stage === 'cutting'
                  ? prev.stage
                  : 'downloading',
                undefined,
                speed,
                eta,
              ),
            }));
          } else if (ev === 'download_completed') {
            void refreshQueue();
            void refreshHistory();
            if (!activeId || activeId === id) {
              setActiveDownload({
                id,
                status: 'complete',
                stage: 'completed',
                progress: 100,
                label: 'Saved to History',
              });
            }
            callbacksRef.current?.onDownloadCompleted?.(data);
          } else if (ev === 'download_failed') {
            const errMsg =
              typeof data.error === 'string' && data.error.trim()
                ? data.error
                : typeof data.error_message === 'string' && data.error_message.trim()
                  ? data.error_message
                  : 'Download failed.';
            void refreshQueue();
            void refreshHistory();
            if (!activeId || activeId === id) {
              setActiveDownload({
                id: null,
                status: 'idle',
                stage: 'failed',
                progress: 0,
                label: '',
              });
            }
            callbacksRef.current?.onDownloadFailed?.(errMsg);
          } else if (ev === 'download_cancelled') {
            void refreshQueue();
            void refreshHistory();
            if (!activeId || activeId === id) {
              setActiveDownload({
                id: null,
                status: 'idle',
                stage: 'cancelled',
                progress: 0,
                label: '',
              });
            }
            callbacksRef.current?.onDownloadCancelled?.(id);
          } else if (ev === 'gdrive_upload_progress') {
            // Patch progress in-memory with ZERO redundant HTTP calls during live streaming
            if (!id) return;
            setDriveUploads((prev) => {
              let found = false;
              const next = prev.map((u) => {
                if (u.id !== id) return u;
                found = true;
                return {
                  ...u,
                  status: 'uploading',
                  uploaded_bytes:
                    typeof data.uploaded_bytes === 'number'
                      ? data.uploaded_bytes
                      : u.uploaded_bytes,
                  file_size:
                    typeof data.file_size === 'number' ? data.file_size : u.file_size,
                  progress_percent:
                    typeof data.progress_percent === 'number'
                      ? data.progress_percent
                      : u.progress_percent,
                  speed_str:
                    typeof data.speed_str === 'string' ? data.speed_str : u.speed_str,
                  eta_str: typeof data.eta_str === 'string' ? data.eta_str : u.eta_str,
                };
              });
              if (!found) {
                void refreshDrive();
                return prev;
              }
              return next;
            });
          } else if (
            ev === 'gdrive_upload_status' ||
            ev === 'gdrive_upload_cancelled'
          ) {
            void refreshDrive();
          } else if (ev === 'gdrive_upload_completed') {
            void refreshDrive();
            callbacksRef.current?.onDriveCompleted?.(data);
          } else if (ev === 'gdrive_upload_failed') {
            const errMsg =
              typeof data.error === 'string'
                ? data.error
                : typeof data.error_message === 'string'
                  ? data.error_message
                  : 'Drive upload failed';
            void refreshDrive();
            callbacksRef.current?.onDriveFailed?.(errMsg);
          }
        } catch {
          // Ignore malformed WS payloads
        }
      };

      ws.onclose = () => {
        setWsConnected(false);
        if (!closed) scheduleReconnect();
      };

      ws.onerror = () => {
        ws?.close();
      };
    };

    const scheduleReconnect = () => {
      if (closed) return;
      const delay = Math.min(15000, 1000 * Math.pow(1.6, attempt));
      attempt += 1;
      reconnectTimer = window.setTimeout(connect, delay);
    };

    connect();

    return () => {
      closed = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      if (ws) ws.close();
    };
  }, [enabled, refreshQueue, refreshHistory, refreshDrive, syncActiveDownloadFromBackend]);

  // Safety-net sync while a specific download is actively running (handles missed WS events)
  useEffect(() => {
    if (!enabled || activeDownload.status !== 'downloading' || !activeDownload.id) return;
    const timer = window.setInterval(() => {
      void syncActiveDownloadFromBackend();
    }, 2000);
    return () => window.clearInterval(timer);
  }, [enabled, activeDownload.status, activeDownload.id, syncActiveDownloadFromBackend]);

  // Light safety-net sync ONLY when WS is disconnected and an upload is actively running
  const hasActiveDriveUpload = driveUploads.some(
    (u) => u.status === 'uploading' || u.status === 'queued',
  );
  useEffect(() => {
    if (!enabled || !hasActiveDriveUpload || wsConnected) return;
    const timer = window.setInterval(() => {
      void refreshDrive();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [enabled, hasActiveDriveUpload, wsConnected, refreshDrive]);

  // Fallback HTTP polling ONLY when WebSocket is disconnected (throttled when tab is hidden)
  useEffect(() => {
    if (!enabled || wsConnected) return;
    let timer: number | null = null;

    const schedule = () => {
      const interval = document.hidden ? 15000 : 4000;
      timer = window.setTimeout(() => {
        if (activeDownloadIdRef.current) {
          void syncActiveDownloadFromBackend();
        } else {
          void refreshQueue();
          void refreshHistory();
        }
        void refreshDrive();
        schedule();
      }, interval);
    };

    const onVisibility = () => {
      if (timer) window.clearTimeout(timer);
      if (!document.hidden) {
        if (activeDownloadIdRef.current) {
          void syncActiveDownloadFromBackend();
        } else {
          void refreshQueue();
          void refreshHistory();
        }
      }
      schedule();
    };

    schedule();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      if (timer) window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [enabled, wsConnected, refreshQueue, refreshHistory, refreshDrive, syncActiveDownloadFromBackend]);

  return {
    backendOnline,
    wsConnected,
    historyItems,
    queueItems,
    driveStatus,
    driveUploads,
    systemStatus,
    activeDownload,
    setActiveDownload,
    refreshHistory,
    refreshQueue,
    refreshDrive,
    refreshAll,
  };
}
