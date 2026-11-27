import React, { useState } from 'react';
import { Search, Loader2, Clipboard, X, AlertCircle, ShieldAlert, Video } from 'lucide-react';
import { VideoMetadata } from '../types';
import { api } from '../api';
import { QualitySelector } from './QualitySelector';

interface UrlAnalyzerProps {
  onDownloadStarted: () => void;
}

export const UrlAnalyzer: React.FC<UrlAnalyzerProps> = ({ onDownloadStarted }) => {
  const [url, setUrl] = useState('');
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [metadata, setMetadata] = useState<VideoMetadata | null>(null);

  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        setUrl(text.trim());
      }
    } catch {
      // Clipboard access not granted or unavailable
    }
  };

  const handleClear = () => {
    setUrl('');
    setError(null);
    setMetadata(null);
  };

  const handleAnalyze = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const targetUrl = url.trim();
    if (!targetUrl) {
      setError('Please enter a valid video URL.');
      return;
    }

    setAnalyzing(true);
    setError(null);
    setMetadata(null);

    try {
      const data = await api.analyzeUrl(targetUrl);
      setMetadata(data);
    } catch (err: any) {
      setError(err.message || 'Failed to inspect media stream from this URL.');
    } finally {
      setAnalyzing(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      {/* Notice Banner */}
      <div className="flex items-start gap-3 p-4 rounded-xl bg-studio-900/50 border border-gold-500/15 text-xs text-studio-400">
        <ShieldAlert className="w-4 h-4 text-gold-400 shrink-0 mt-0.5" />
        <div>
          <span className="font-semibold text-gold-300">SAVO Universal Engine:</span> Download media that you own or have explicit authorization to download. High-fidelity stream preservation and studio-grade editing transcoding.
        </div>
      </div>

      {/* URL Input Form Card */}
      <div className="p-6 rounded-2xl glass-panel shadow-xl">
        <form onSubmit={handleAnalyze} className="space-y-4">
          <label className="block text-sm font-semibold text-studio-200">
            Universal Media URL
          </label>
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
            <div className="relative flex-1">
              <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-studio-500">
                <Search className="w-4 h-4 text-gold-400/60" />
              </div>
              <input
                type="url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="Paste media URL from YouTube or supported platforms (e.g. https://www.youtube.com/watch?v=...)"
                disabled={analyzing}
                className="w-full pl-10 pr-20 py-3 bg-studio-900/90 border border-studio-700/80 rounded-xl text-sm text-white placeholder-studio-500 focus:outline-none focus:ring-2 focus:ring-gold-500 focus:border-transparent transition-all shadow-inner"
              />
              <div className="absolute inset-y-0 right-0 pr-2 flex items-center gap-1">
                {url && (
                  <button
                    type="button"
                    onClick={handleClear}
                    className="p-1.5 rounded-lg text-studio-400 hover:text-white hover:bg-studio-800 transition-colors"
                    title="Clear"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={handlePaste}
                  className="px-2.5 py-1.5 rounded-lg bg-studio-800 hover:bg-studio-750 text-xs font-semibold text-studio-300 hover:text-white transition-colors flex items-center gap-1 border border-studio-700/50"
                  title="Paste from clipboard"
                >
                  <Clipboard className="w-3.5 h-3.5 text-gold-400" />
                  <span>Paste</span>
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={analyzing || !url.trim()}
              className="w-full sm:w-auto px-6 py-3 rounded-xl bg-gradient-to-r from-gold-500 via-gold-400 to-gold-600 hover:from-gold-400 hover:to-gold-500 text-charcoal-950 font-bold text-sm disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 shadow-lg shadow-gold-500/20 transition-all shrink-0 cursor-pointer"
            >
              {analyzing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin text-charcoal-950" />
                  <span>Analyzing Streams...</span>
                </>
              ) : (
                <>
                  <Video className="w-4 h-4 text-charcoal-950" />
                  <span>Inspect Streams</span>
                </>
              )}
            </button>
          </div>
        </form>

        {/* Error Notification */}
        {error && (
          <div className="mt-4 p-4 rounded-xl bg-red-950/40 border border-red-800/60 flex items-start gap-3 text-red-200 text-sm">
            <AlertCircle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="font-semibold text-red-300">Analysis Error</div>
              <div className="text-xs text-red-300/90 leading-relaxed font-mono whitespace-pre-wrap">{error}</div>
            </div>
          </div>
        )}
      </div>

      {/* Video Details & Quality Selection */}
      {metadata && (
        <QualitySelector
          metadata={metadata}
          onDownloadStarted={onDownloadStarted}
        />
      )}
    </div>
  );
};
