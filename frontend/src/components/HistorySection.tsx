import { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  ArrowUpRight,
  Check,
  Cloud,
  CloudUpload,
  Copy,
  Loader2,
  RotateCcw,
  Search,
  Trash2,
} from 'lucide-react';
import type { DownloadRecord } from '../types/savo';
import type { BackendDriveUpload } from '../services/savoApi';
import {
  filterHistoryRecords,
  formatDuration,
  formatFileSize,
} from '../utils/mediaParser';
import {
  LIQUID_CONTENT_TRANSITION,
  LiquidSegmentedControl,
} from './LiquidSegmentedControl';

interface HistorySectionProps {
  records: DownloadRecord[];
  driveUploadsByDownloadId?: Map<string, BackendDriveUpload>;
  reduceMotion?: boolean;
  onReopen: (record: DownloadRecord) => void;
  onDelete: (id: string) => void;
  onCopyLink: (url: string) => void;
  onUploadToDrive?: (record: DownloadRecord, existingUpload?: BackendDriveUpload) => void;
  onGoHome: () => void;
}

const FILTER_TABS: Array<{
  value: 'all' | 'video' | 'audio' | 'clip';
  label: string;
}> = [
  { value: 'all', label: 'All' },
  { value: 'video', label: 'Video' },
  { value: 'audio', label: 'Audio' },
  { value: 'clip', label: 'Clips' },
];

export function HistorySection({
  records,
  driveUploadsByDownloadId,
  reduceMotion = false,
  onReopen,
  onDelete,
  onCopyLink,
  onUploadToDrive,
  onGoHome,
}: HistorySectionProps) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'video' | 'audio' | 'clip'>('all');

  const filtered = useMemo(
    () => filterHistoryRecords(records, query, filter),
    [records, query, filter],
  );

  const totalSizeMB = useMemo(
    () => records.reduce((acc, r) => acc + r.sizeMB, 0),
    [records],
  );

  return (
    <section
      aria-label="Download History"
      className="mx-auto w-full max-w-[1440px] px-4 pb-12 pt-6 sm:px-8 lg:px-12"
    >
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
        className="mb-6 flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between"
      >
        <h1
          className="font-display text-2xl font-semibold tracking-tight sm:text-3xl"
          style={{ color: 'var(--savo-ink)' }}
        >
          History
        </h1>
        <p className="text-xs tabular-nums sm:text-sm" style={{ color: 'var(--savo-ink-muted)' }}>
          {records.length} items · {formatFileSize(totalSizeMB)}
        </p>
      </motion.div>

      <div className="savo-glass savo-lg-track overflow-hidden rounded-[28px]">
        <div
          className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between sm:px-6"
          style={{ borderBottom: '1px solid var(--savo-divider)' }}
        >
          <LiquidSegmentedControl
            layoutId="history-filter"
            options={FILTER_TABS}
            value={filter}
            onChange={setFilter}
            ariaLabel="Filter history by type"
            role="tablist"
            reduceMotion={reduceMotion}
          />

          <div className="savo-glass-well flex w-full items-center gap-2.5 rounded-2xl px-3.5 py-2 sm:w-72">
            <Search className="h-4 w-4 shrink-0" style={{ color: 'var(--savo-ink-muted)' }} />
            <label htmlFor="history-search" className="sr-only">
              Search downloads
            </label>
            <input
              id="history-search"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search archive..."
              className="w-full min-w-0 bg-transparent text-sm focus:outline-none"
              style={{ color: 'var(--savo-ink)' }}
            />
          </div>
        </div>

        <motion.div
          key={`${filter}-${filtered.length === 0 ? 'empty' : 'list'}`}
          initial={reduceMotion ? { opacity: 0.9 } : { opacity: 0.45, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={reduceMotion ? { duration: 0.01 } : LIQUID_CONTENT_TRANSITION}
        >
          {filtered.length === 0 ? (
            <div className="flex flex-col items-center justify-center px-6 py-20 text-center">
              <h2
                className="font-display text-lg font-semibold"
                style={{ color: 'var(--savo-ink)' }}
              >
                No matching items
              </h2>
              <p className="mt-1.5 text-sm" style={{ color: 'var(--savo-ink-muted)' }}>
                {records.length === 0
                  ? 'Analyze a URL on Home to save items here.'
                  : 'Clear your search or switch filters.'}
              </p>
              <button
                type="button"
                onClick={() => {
                  if (records.length === 0) onGoHome();
                  else {
                    setQuery('');
                    setFilter('all');
                  }
                }}
                className="savo-btn-primary mt-5 min-h-[42px] rounded-2xl px-5 text-sm font-semibold"
              >
                {records.length === 0 ? 'Go Home' : 'Reset'}
              </button>
            </div>
          ) : (
            <div>
              {filtered.map((item, idx) => {
                const upload = driveUploadsByDownloadId?.get(item.id);
                const uStatus = upload?.status ?? 'idle';
                const isUploading = uStatus === 'uploading' || uStatus === 'queued';
                const isUploaded = uStatus === 'completed' || item.status === 'synced';
                const isFailed = uStatus === 'failed' || uStatus === 'cancelled';
                const pct = Math.max(0, Math.min(100, Math.round(upload?.progress_percent ?? 0)));

                const driveLabel = isUploading
                  ? `Uploading ${item.title} to Google Drive (${pct}%)`
                  : isUploaded
                    ? `Uploaded to Google Drive — Open ${item.title}`
                    : isFailed
                      ? `Retry Google Drive upload for ${item.title}${upload?.error_message ? `: ${upload.error_message}` : ''}`
                      : `Upload ${item.title} to Google Drive`;

                const statusText = isUploading
                  ? `Uploading to Drive (${pct}%)`
                  : isUploaded
                    ? 'In Drive'
                    : isFailed
                      ? 'Drive upload failed'
                      : 'Local';

                return (
                  <div
                    key={item.id}
                    className="savo-glass-row flex flex-col gap-4 px-5 py-4 sm:px-6 md:flex-row md:items-center md:justify-between"
                    style={idx > 0 ? { borderTop: '1px solid var(--savo-divider)' } : undefined}
                  >
                    <div className="flex min-w-0 items-center gap-4">
                      <div className="savo-media-frame relative h-16 w-28 shrink-0 overflow-hidden rounded-2xl bg-slate-900">
                        <img
                          src={item.thumbnail}
                          alt={item.title}
                          referrerPolicy="no-referrer"
                          className="h-full w-full object-cover"
                        />
                      </div>
                      <div className="min-w-0">
                        <p
                          className="truncate font-display text-sm font-semibold sm:text-base"
                          style={{ color: 'var(--savo-ink)' }}
                        >
                          {item.title}
                        </p>
                        <p className="mt-1 text-xs" style={{ color: 'var(--savo-ink-muted)' }}>
                          {item.platformName} · {item.qualityLabel} · {item.format} ·{' '}
                          <span className="font-mono tabular-nums">
                            {formatDuration(item.durationSec)}
                          </span>{' '}
                          ·{' '}
                          <span className="font-mono tabular-nums">
                            {formatFileSize(item.sizeMB)}
                          </span>
                        </p>
                        <p className="mt-0.5 text-xs" style={{ color: 'var(--savo-ink-muted)' }}>
                          {item.downloadedAt} ·{' '}
                          <span
                            className={
                              isUploaded
                                ? 'text-emerald-400'
                                : isFailed
                                  ? 'text-rose-400'
                                  : isUploading
                                    ? 'text-cyan-400'
                                    : undefined
                            }
                          >
                            {statusText}
                          </span>
                        </p>
                      </div>
                    </div>

                    {/* Exact action order: 1. Open -> 2. Copy -> 3. Google Drive Upload -> 4. Delete */}
                    <div className="flex shrink-0 items-center gap-2 self-end md:self-center">
                      <button
                        type="button"
                        onClick={() => onReopen(item)}
                        aria-label={`Open ${item.title} in downloader`}
                        className="savo-btn-glass inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3.5 text-xs font-medium whitespace-nowrap"
                      >
                        <ArrowUpRight className="h-3.5 w-3.5" />
                        <span>Open</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onCopyLink(item.url)}
                        aria-label={`Copy link for ${item.title}`}
                        className="savo-icon-glass inline-flex h-[38px] w-[38px] items-center justify-center rounded-xl"
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={isUploading}
                        onClick={() => onUploadToDrive?.(item, upload)}
                        aria-label={driveLabel}
                        title={driveLabel}
                        className={`savo-icon-glass inline-flex h-[38px] w-[38px] items-center justify-center rounded-xl disabled:cursor-not-allowed disabled:opacity-75 ${
                          isUploaded
                            ? '!text-emerald-400'
                            : isFailed
                              ? '!text-rose-400 hover:!text-rose-300'
                              : isUploading
                                ? '!text-cyan-400'
                                : ''
                        }`}
                      >
                        {isUploading ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : isUploaded ? (
                          <span className="relative inline-flex items-center justify-center">
                            <Cloud className="h-3.5 w-3.5" />
                            <Check className="absolute h-2 w-2 translate-y-[0.5px]" strokeWidth={3} />
                          </span>
                        ) : isFailed ? (
                          <RotateCcw className="h-3.5 w-3.5" />
                        ) : (
                          <CloudUpload className="h-3.5 w-3.5" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => onDelete(item.id)}
                        aria-label={`Delete ${item.title}`}
                        className="savo-icon-glass inline-flex h-[38px] w-[38px] items-center justify-center rounded-xl hover:!text-rose-500"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </motion.div>
      </div>
    </section>
  );
}
