import React, { useState } from 'react';
import {
  Download,
  RotateCcw,
  XCircle,
  Clock,
  Gauge,
  Film,
  Scissors,
  Music,
  CheckCircle2,
  AlertCircle,
  Inbox,
  ChevronDown,
  ChevronUp,
  Terminal,
  Layers,
  ArrowRight
} from 'lucide-react';
import { DownloadItem } from '../types';
import { api } from '../api';

interface DownloadQueueProps {
  queue: DownloadItem[];
  onRefresh: () => void;
  onNavigateToAnalyzer: () => void;
}

export const DownloadQueue: React.FC<DownloadQueueProps> = ({
  queue,
  onRefresh,
  onNavigateToAnalyzer
}) => {
  const [expandedLogs, setExpandedLogs] = useState<Record<string, boolean>>({});

  const toggleLogs = (id: string) => {
    setExpandedLogs((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleCancel = async (id: string) => {
    try {
      await api.cancelDownload(id);
      onRefresh();
    } catch (err) {
      console.error('Failed to cancel download:', err);
    }
  };

  const handleRetry = async (id: string) => {
    try {
      await api.retryDownload(id);
      onRefresh();
    } catch (err) {
      console.error('Failed to retry download:', err);
    }
  };

  const getModeBadge = (mode: string) => {
    switch (mode) {
      case 'editing':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold bg-purple-950/60 border border-purple-800/80 text-purple-300">
            <Scissors className="w-3 h-3" />
            <span>Editing NLE</span>
          </span>
        );
      case 'audio':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-950/60 border border-emerald-800/80 text-emerald-300">
            <Music className="w-3 h-3" />
            <span>Audio Only</span>
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold bg-blue-950/60 border border-blue-800/80 text-blue-300">
            <Film className="w-3 h-3" />
            <span>Original</span>
          </span>
        );
    }
  };

  const getStageLabel = (stage: string) => {
    switch (stage) {
      case 'request_received':
        return 'Request Received';
      case 'validating_url':
        return 'Validating URL';
      case 'extracting_info':
        return 'Extracting Streams';
      case 'preparing':
        return 'Preparing Download';
      case 'downloading_video':
        return 'Downloading Video';
      case 'downloading_audio':
        return 'Downloading Audio';
      case 'merging':
        return 'Merging Streams (FFmpeg)';
      case 'processing':
        return 'FFmpeg Transcoding';
      case 'saving':
        return 'Saving Final File';
      case 'completed':
        return 'Completed';
      case 'failed':
        return 'Failed';
      case 'cancelled':
        return 'Cancelled';
      default:
        return stage.replace('_', ' ');
    }
  };

  const getStatusBadge = (item: DownloadItem) => {
    const { status, stage } = item;
    if (status === 'completed') {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-brand-emerald/15 border border-brand-emerald/40 text-brand-emerald">
          <CheckCircle2 className="w-3.5 h-3.5" />
          <span>Completed</span>
        </span>
      );
    }
    if (status === 'failed') {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-red-950/60 border border-red-800 text-red-400">
          <AlertCircle className="w-3.5 h-3.5" />
          <span>Failed</span>
        </span>
      );
    }
    if (status === 'cancelled') {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-studio-800 text-studio-400">
          <span>Cancelled</span>
        </span>
      );
    }
    if (stage === 'merging' || stage === 'processing') {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-purple-500/15 border border-purple-500/40 text-purple-400 animate-pulse">
          <span className="w-1.5 h-1.5 rounded-full bg-purple-400"></span>
          <span>{getStageLabel(stage)}</span>
        </span>
      );
    }
    if (status === 'downloading' || stage.startsWith('downloading')) {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-gold-500/15 border border-gold-500/40 text-gold-300 animate-pulse">
          <span className="w-1.5 h-1.5 rounded-full bg-gold-400"></span>
          <span>{getStageLabel(stage)}</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-studio-800 border border-studio-700 text-studio-300">
        <Clock className="w-3 h-3 text-studio-400" />
        <span>{getStageLabel(stage || 'queued')}</span>
      </span>
    );
  };

  // Render Pipeline Stage Stepper
  const renderStageStepper = (item: DownloadItem) => {
    const isAudioOnly = item.download_mode === 'audio' || item.selected_quality === 'audio';
    const isEditing = item.download_mode === 'editing';

    // Build relevant pipeline stages dynamically
    const stages: Array<{ id: string; label: string }> = [
      { id: 'request_received', label: 'Received' },
      { id: 'preparing', label: 'Preparing' },
      { id: isAudioOnly ? 'downloading_audio' : 'downloading_video', label: isAudioOnly ? 'Audio Stream' : 'Video Stream' },
    ];

    if (!isAudioOnly) {
      stages.push({ id: 'downloading_audio', label: 'Audio Stream' });
      stages.push({ id: 'merging', label: 'Stream Merge' });
    }

    if (isEditing) {
      stages.push({ id: 'processing', label: 'NLE Transcode' });
    }

    stages.push({ id: 'saving', label: 'Finalizing' });
    stages.push({ id: 'completed', label: 'Done' });

    // Stage order mapping
    const stageOrder: Record<string, number> = {
      request_received: 0,
      validating_url: 0,
      extracting_info: 1,
      preparing: 1,
      downloading_video: 2,
      downloading_audio: isAudioOnly ? 2 : 3,
      merging: 4,
      processing: 5,
      saving: 6,
      completed: 7,
      failed: -1,
      cancelled: -1
    };

    const currentOrder = stageOrder[item.stage] !== undefined ? stageOrder[item.stage] : 0;

    return (
      <div className="pt-2 pb-1 border-t border-studio-800/60">
        <div className="flex items-center justify-between text-[11px] text-studio-400 overflow-x-auto pb-1 gap-1">
          {stages.map((st, idx) => {
            const thisOrder = idx;
            const isFinished = item.status === 'completed' || currentOrder > thisOrder;
            const isCurrent = currentOrder === thisOrder && item.status !== 'completed' && item.status !== 'failed' && item.status !== 'cancelled';

            return (
              <div key={st.id} className="flex items-center gap-1 shrink-0">
                <div className={`flex items-center gap-1 px-2 py-0.5 rounded-md font-medium transition-all ${
                  isFinished
                    ? 'bg-emerald-950/40 text-emerald-400 border border-emerald-800/40'
                    : isCurrent
                      ? 'bg-brand-accent/20 text-brand-accent border border-brand-accent/50 font-bold animate-pulse'
                      : 'text-studio-500 bg-studio-900/40'
                }`}>
                  {isFinished ? (
                    <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                  ) : isCurrent ? (
                    <span className="w-2 h-2 rounded-full bg-brand-accent"></span>
                  ) : (
                    <span className="w-1.5 h-1.5 rounded-full bg-studio-600"></span>
                  )}
                  <span>{st.label}</span>
                </div>
                {idx < stages.length - 1 && (
                  <ArrowRight className="w-2.5 h-2.5 text-studio-700 shrink-0" />
                )}
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  if (queue.length === 0) {
    return (
      <div className="max-w-4xl mx-auto rounded-2xl glass-panel p-12 text-center space-y-4">
        <div className="w-16 h-16 rounded-2xl bg-studio-900 border border-studio-800 flex items-center justify-center mx-auto text-studio-500">
          <Inbox className="w-8 h-8" />
        </div>
        <div className="space-y-1">
          <h3 className="text-lg font-bold text-white">No Active Downloads</h3>
          <p className="text-xs text-studio-400 max-w-sm mx-auto">
            Your download queue is clear. Inspect a video link in the Analyzer to queue up new media.
          </p>
        </div>
        <button
          onClick={onNavigateToAnalyzer}
          className="px-5 py-2.5 rounded-xl bg-studio-800 hover:bg-studio-750 border border-studio-700/60 text-xs font-bold text-white transition-all shadow-sm"
        >
          Go to Analyzer
        </button>
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto space-y-4">
      <div className="flex items-center justify-between">
        <div className="text-xs font-semibold text-studio-400">
          Active Queue ({queue.length} items)
        </div>
        <button
          onClick={onRefresh}
          className="text-xs text-studio-400 hover:text-white flex items-center gap-1"
        >
          <RotateCcw className="w-3 h-3" />
          <span>Refresh</span>
        </button>
      </div>

      <div className="space-y-4">
        {queue.map((item) => {
          const isLogsOpen = !!expandedLogs[item.id];
          const logsList = item.logs || [];

          return (
            <div
              key={item.id}
              className="rounded-xl glass-panel p-5 border border-studio-800/80 shadow-md space-y-4 transition-all"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-3.5 flex-1 min-w-0">
                  {item.thumbnail ? (
                    <img
                      src={item.thumbnail}
                      alt=""
                      className="w-20 h-12 object-cover rounded-lg bg-studio-900 shrink-0 border border-studio-800 shadow"
                    />
                  ) : (
                    <div className="w-20 h-12 rounded-lg bg-studio-900 border border-studio-800 flex items-center justify-center text-studio-600 shrink-0">
                      <Download className="w-4 h-4" />
                    </div>
                  )}

                  <div className="min-w-0 flex-1">
                    <h4 className="text-sm font-bold text-white truncate leading-tight" title={item.title || item.url}>
                      {item.title || item.url}
                    </h4>
                    <div className="flex items-center gap-2 mt-1.5">
                      {getModeBadge(item.download_mode)}
                      <span className="text-[11px] font-mono text-studio-300 bg-studio-900 px-1.5 py-0.5 rounded border border-studio-800">
                        {item.selected_quality === 'audio' ? item.audio_format.toUpperCase() : `${item.selected_quality}p`}
                      </span>
                      {item.uploader && (
                        <span className="text-[11px] text-studio-400 truncate">
                          • {item.uploader}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2.5 shrink-0 self-end sm:self-center">
                  {getStatusBadge(item)}

                  {item.status === 'completed' && (
                    <a
                      href={api.getDownloadFileUrl(item.id, item.access_token)}
                      download
                      className="px-3 py-1.5 rounded-lg bg-gold-500/20 hover:bg-gold-500/30 border border-gold-500/40 text-xs font-semibold text-gold-300 hover:text-gold-200 flex items-center gap-1.5 transition-all shadow-sm"
                      title="Download file directly to this device"
                    >
                      <Download className="w-3.5 h-3.5 text-gold-400" />
                      <span>Save to Device</span>
                    </a>
                  )}

                  {item.status === 'downloading' || item.status === 'queued' || item.status === 'processing' ? (
                    <button
                      onClick={() => handleCancel(item.id)}
                      className="p-1.5 rounded-lg text-studio-400 hover:text-red-400 hover:bg-red-950/30 transition-colors"
                      title="Cancel download"
                    >
                      <XCircle className="w-4 h-4" />
                    </button>
                  ) : (
                    <button
                      onClick={() => handleRetry(item.id)}
                      className="p-1.5 rounded-lg text-studio-400 hover:text-brand-accent hover:bg-studio-800 transition-colors"
                      title="Retry download"
                    >
                      <RotateCcw className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>

              {/* Live Progress Bar & Stats */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2 font-mono">
                    <span className="font-bold text-studio-100">
                      {item.progress_percent > 0 ? `${item.progress_percent.toFixed(1)}%` : '0.0%'}
                    </span>
                    {(item.downloaded_size_str || item.total_size_str) && (
                      <span className="text-studio-400 text-[11px]">
                        ({item.downloaded_size_str || '0B'} / {item.total_size_str || 'calculating...'})
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-3 text-[11px] text-studio-400 font-mono">
                    {item.speed && (
                      <div className="flex items-center gap-1">
                        <Gauge className="w-3 h-3 text-studio-500" />
                        <span>{item.speed}</span>
                      </div>
                    )}
                    {item.eta && (
                      <div className="flex items-center gap-1">
                        <Clock className="w-3 h-3 text-studio-500" />
                        <span>ETA {item.eta}</span>
                      </div>
                    )}
                  </div>
                </div>

                <div className="w-full h-2.5 bg-studio-900 rounded-full overflow-hidden border border-studio-800">
                  <div
                    className={`h-full transition-all duration-300 rounded-full ${
                      item.status === 'processing' || item.stage === 'merging' || item.stage === 'processing'
                        ? 'bg-gradient-to-r from-purple-500 to-indigo-500 w-full animate-pulse'
                        : 'bg-gradient-to-r from-gold-600 via-gold-400 to-gold-300 shadow-gold-sm'
                    }`}
                    style={{
                      width: item.status === 'processing' || item.stage === 'merging' || item.stage === 'processing'
                        ? '100%'
                        : `${Math.min(100, Math.max(item.progress_percent, item.status === 'completed' ? 100 : 0))}%`
                    }}
                  />
                </div>
              </div>

              {/* Dynamic Processing Stages Stepper */}
              {renderStageStepper(item)}

              {/* Error Message if Failed */}
              {item.error_message && (
                <div className="p-3.5 rounded-xl bg-red-950/40 border border-red-900/60 text-xs text-red-300 font-mono whitespace-pre-wrap">
                  {item.error_message}
                </div>
              )}

              {/* Collapsible Activity Log Feed */}
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => toggleLogs(item.id)}
                  className="flex items-center gap-1.5 text-xs text-studio-400 hover:text-studio-200 transition-colors font-medium select-none"
                >
                  <Terminal className="w-3.5 h-3.5 text-brand-accent" />
                  <span>Activity Log ({logsList.length} events)</span>
                  {isLogsOpen ? (
                    <ChevronUp className="w-3.5 h-3.5 ml-0.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5 ml-0.5" />
                  )}
                </button>

                {isLogsOpen && (
                  <div className="mt-2.5 p-3 rounded-xl bg-studio-950/80 border border-studio-800/80 space-y-1.5 max-h-48 overflow-y-auto font-mono text-[11px]">
                    {logsList.length === 0 ? (
                      <span className="text-studio-600">No activity logged yet.</span>
                    ) : (
                      logsList.map((log, idx) => {
                        const timeStr = log.timestamp ? new Date(log.timestamp).toLocaleTimeString() : '';
                        return (
                          <div key={idx} className="flex items-start gap-2 leading-relaxed">
                            <span className="text-studio-500 shrink-0">[{timeStr}]</span>
                            <span className="text-brand-accent shrink-0">[{log.stage}]</span>
                            <span className="text-studio-300">{log.message}</span>
                          </div>
                        );
                      })
                    )}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
