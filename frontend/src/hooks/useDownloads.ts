import { useState, useEffect, useRef, useCallback } from 'react';
import { DownloadItem, ActivityLog, GoogleDriveUploadItem } from '../types';
import { api, getApiBaseUrl, getApiKey } from '../api';

export function useDownloads() {
  const [queue, setQueue] = useState<DownloadItem[]>([]);
  const [history, setHistory] = useState<DownloadItem[]>([]);
  const [gdriveUploads, setGdriveUploads] = useState<GoogleDriveUploadItem[]>([]);
  const [wsConnected, setWsConnected] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);

  const refreshAll = useCallback(async () => {
    try {
      const [queueData, historyData, gdriveData] = await Promise.all([
        api.getQueue(),
        api.getHistory(),
        api.listGoogleDriveUploads().catch(() => [] as GoogleDriveUploadItem[])
      ]);
      setQueue(queueData);
      setHistory(historyData);
      setGdriveUploads(gdriveData);
    } catch (err) {
      console.error('Failed to refresh downloads data:', err);
    }
  }, []);

  // WebSocket Connection
  useEffect(() => {
    let reconnectTimeout: any;

    const connectWs = () => {
      const base = getApiBaseUrl();
      let wsUrl: string;

      if (base.startsWith('http://') || base.startsWith('https://')) {
        const wsProto = base.startsWith('https://') ? 'wss:' : 'ws:';
        const hostAndPath = base.replace(/^https?:\/\//, '');
        wsUrl = `${wsProto}//${hostAndPath}/ws`;
      } else {
        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        wsUrl = `${protocol}//${window.location.host}${base}/ws`;
      }

      const key = getApiKey();
      if (key) {
        wsUrl += `${wsUrl.includes('?') ? '&' : '?'}token=${encodeURIComponent(key)}`;
      }

      try {
        const ws = new WebSocket(wsUrl);
        wsRef.current = ws;

        ws.onopen = () => {
          setWsConnected(true);
        };

        ws.onmessage = (event) => {
          try {
            const message = JSON.parse(event.data);
            const { type, data } = message;

            if (type === 'download_progress') {
              setQueue((prev) =>
                prev.map((item) =>
                  item.id === data.id
                    ? {
                        ...item,
                        progress_percent: data.progress_percent,
                        speed: data.speed,
                        eta: data.eta,
                        downloaded_size_str: data.downloaded_size_str || item.downloaded_size_str,
                        total_size_str: data.total_size_str || item.total_size_str,
                        status: data.status || item.status
                      }
                    : item
                )
              );
            } else if (type === 'download_stage') {
              setQueue((prev) =>
                prev.map((item) => {
                  if (item.id !== data.id) return item;
                  const newLog: ActivityLog = data.log;
                  const existingLogs = item.logs || [];
                  const updatedLogs = [...existingLogs, newLog];
                  return {
                    ...item,
                    stage: data.stage || item.stage,
                    status: data.status || item.status,
                    logs: updatedLogs
                  };
                })
              );
            } else if (
              type === 'download_queued' ||
              type === 'download_completed' ||
              type === 'download_failed' ||
              type === 'download_cancelled' ||
              type === 'download_status'
            ) {
              refreshAll();
            } else if (type === 'gdrive_upload_progress') {
              setGdriveUploads((prev) =>
                prev.map((u) =>
                  u.id === data.id
                    ? {
                        ...u,
                        uploaded_bytes: data.uploaded_bytes ?? u.uploaded_bytes,
                        progress_percent: data.progress_percent ?? u.progress_percent,
                        status: data.status || u.status,
                        speed_bps: data.speed_bps ?? u.speed_bps,
                        speed_mbps: data.speed_mbps ?? u.speed_mbps,
                        speed_str: data.speed_str ?? u.speed_str,
                        eta_seconds: data.eta_seconds !== undefined ? data.eta_seconds : u.eta_seconds,
                        eta_str: data.eta_str ?? u.eta_str,
                        chunk_size_bytes: data.chunk_size_bytes ?? u.chunk_size_bytes,
                        transfer_state: data.transfer_state ?? u.transfer_state,
                        stalled_seconds: data.stalled_seconds !== undefined ? data.stalled_seconds : u.stalled_seconds,
                        transfer_note: data.transfer_note !== undefined ? data.transfer_note : u.transfer_note,
                        diagnostics: data.diagnostics !== undefined ? data.diagnostics : u.diagnostics
                      }
                    : u
                )
              );
            } else if (
              type === 'gdrive_upload_status' ||
              type === 'gdrive_upload_completed' ||
              type === 'gdrive_upload_failed' ||
              type === 'gdrive_upload_cancelled'
            ) {
              setGdriveUploads((prev) => {
                const idx = prev.findIndex((u) => u.id === data.id);
                if (idx >= 0) {
                  const next = [...prev];
                  next[idx] = { ...next[idx], ...data };
                  return next;
                }
                return [data, ...prev];
              });
            }
          } catch (e) {
            console.error('Error handling WebSocket message:', e);
          }
        };

        ws.onclose = () => {
          setWsConnected(false);
          reconnectTimeout = setTimeout(connectWs, 3000);
        };

        ws.onerror = () => {
          setWsConnected(false);
          ws.close();
        };
      } catch (err) {
        setWsConnected(false);
        reconnectTimeout = setTimeout(connectWs, 5000);
      }
    };

    // Initial fetch on mount
    refreshAll();

    // Smart polling fallback: only runs if WebSocket is NOT connected.
    // When tab is hidden, backs off to 15s; when visible, runs every 3s.
    let pollTimer: any = null;

    const schedulePoll = () => {
      if (pollTimer) clearTimeout(pollTimer);
      // Suppress polling completely if WebSocket is active and healthy
      if (wsConnected) return;

      const delay = document.visibilityState === 'hidden' ? 15000 : 3000;
      pollTimer = setTimeout(async () => {
        if (!wsConnected) {
          await refreshAll();
          schedulePoll();
        }
      }, delay);
    };

    schedulePoll();

    const handleVisibilityChange = () => {
      if (!wsConnected) {
        if (document.visibilityState === 'visible') {
          refreshAll();
        }
        schedulePoll();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      clearTimeout(reconnectTimeout);
      if (pollTimer) clearTimeout(pollTimer);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (wsRef.current) {
        wsRef.current.close();
      }
    };
  }, [refreshAll, wsConnected]);

  return {
    queue,
    history,
    gdriveUploads,
    wsConnected,
    refreshAll,
    setQueue,
    setHistory,
    setGdriveUploads
  };
}
