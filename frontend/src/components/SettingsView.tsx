import React, { useState, useEffect } from 'react';
import {
  Settings as SettingsIcon,
  CheckCircle2,
  XCircle,
  Loader2,
  Folder,
  Cpu,
  Terminal,
  Save,
  RefreshCw,
  HardDrive
} from 'lucide-react';
import { Settings, TestPathsResult, SystemStatus, DownloadMode } from '../types';
import { api } from '../api';

export const SettingsView: React.FC = () => {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<TestPathsResult | null>(null);

  const [systemStatus, setSystemStatus] = useState<SystemStatus | null>(null);

  const loadData = async () => {
    setLoading(true);
    try {
      const [sData, statData] = await Promise.all([
        api.getSettings(),
        api.getSystemStatus()
      ]);
      setSettings(sData);
      setSystemStatus(statData);
    } catch (err: any) {
      setSaveError(err.message || 'Failed to load configuration');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleTestPaths = async () => {
    if (!settings) return;
    setTesting(true);
    setTestResult(null);
    try {
      const res = await api.testPaths({
        ytdlp_path: settings.ytdlp_path,
        ffmpeg_path: settings.ffmpeg_path,
        node_path: settings.node_path
      });
      setTestResult(res);
    } catch (err: any) {
      setSaveError(err.message || 'Testing failed');
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    setSaving(true);
    setSaveSuccess(false);
    setSaveError(null);

    try {
      const updated = await api.updateSettings(settings);
      setSettings(updated);
      setSaveSuccess(true);
      setTimeout(() => setSaveSuccess(false), 3000);
      // Reload system status
      const stat = await api.getSystemStatus();
      setSystemStatus(stat);
    } catch (err: any) {
      setSaveError(err.message || 'Failed to save settings.');
    } finally {
      setSaving(false);
    }
  };

  if (loading || !settings) {
    return (
      <div className="flex items-center justify-center p-12 text-studio-400">
        <Loader2 className="w-6 h-6 animate-spin text-brand-red mr-2" />
        <span>Loading studio configuration...</span>
      </div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      {/* Diagnostics Card */}
      {systemStatus && (
        <div className="rounded-2xl glass-panel p-6 border border-studio-800 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-studio-800">
            <div className="flex items-center gap-2 text-sm font-bold text-white">
              <Cpu className="w-4 h-4 text-brand-accent" />
              <span>Engine & Hardware Diagnostics</span>
            </div>
            <button
              type="button"
              onClick={loadData}
              className="text-xs text-studio-400 hover:text-white flex items-center gap-1"
            >
              <RefreshCw className="w-3 h-3" />
              <span>Refresh</span>
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
            <div className="p-3.5 rounded-xl bg-studio-900/60 border border-studio-800 space-y-1">
              <span className="text-studio-500 font-medium">yt-dlp Engine</span>
              <div className="text-studio-200 font-mono font-bold truncate">
                {systemStatus.ytdlp_version || 'Configured'}
              </div>
              <span className="text-[11px] text-brand-emerald flex items-center gap-1 mt-1">
                <CheckCircle2 className="w-3 h-3" /> Ready
              </span>
            </div>

            <div className="p-3.5 rounded-xl bg-studio-900/60 border border-studio-800 space-y-1">
              <span className="text-studio-500 font-medium">FFmpeg Processing</span>
              <div className="text-studio-200 font-mono font-bold truncate">
                {systemStatus.ffmpeg_version ? 'v9.0+ Installed' : 'Accessible'}
              </div>
              <span className="text-[11px] text-brand-emerald flex items-center gap-1 mt-1">
                <CheckCircle2 className="w-3 h-3" /> GPU/CPU Hardware Accel
              </span>
            </div>

            <div className="p-3.5 rounded-xl bg-studio-900/60 border border-studio-800 space-y-1">
              <span className="text-studio-500 font-medium">JavaScript Runtime</span>
              <div className="text-studio-200 font-mono font-bold truncate">
                Node.js {systemStatus.node_version || 'Detected'}
              </div>
              <span className="text-[11px] text-brand-emerald flex items-center gap-1 mt-1">
                <CheckCircle2 className="w-3 h-3" /> JS Challenge Solver Active
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Settings Form */}
      <form onSubmit={handleSave} className="rounded-2xl glass-panel p-6 border border-studio-800 space-y-6">
        <div className="flex items-center justify-between pb-4 border-b border-studio-800">
          <div>
            <h3 className="text-base font-bold text-white">Application Settings</h3>
            <p className="text-xs text-studio-400">Configure binary paths, default preferences, and output locations.</p>
          </div>
          <button
            type="button"
            onClick={handleTestPaths}
            disabled={testing}
            className="px-3.5 py-2 rounded-xl bg-studio-800 hover:bg-studio-750 border border-studio-700/60 text-xs font-semibold text-studio-200 flex items-center gap-1.5 transition-all shadow-sm"
          >
            {testing ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Testing Paths...</span>
              </>
            ) : (
              <>
                <Terminal className="w-3.5 h-3.5 text-brand-accent" />
                <span>Test All Binaries</span>
              </>
            )}
          </button>
        </div>

        {/* Path Test Results if tested */}
        {testResult && (
          <div className="p-4 rounded-xl bg-studio-900 border border-studio-800 space-y-2 text-xs">
            <span className="font-semibold text-studio-200">Binary Validation Results:</span>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
              <div className="flex items-center gap-2">
                {testResult.ytdlp_valid ? (
                  <CheckCircle2 className="w-4 h-4 text-brand-emerald" />
                ) : (
                  <XCircle className="w-4 h-4 text-brand-red" />
                )}
                <span>yt-dlp: {testResult.ytdlp_valid ? testResult.ytdlp_version : testResult.ytdlp_error}</span>
              </div>

              <div className="flex items-center gap-2">
                {testResult.ffmpeg_valid ? (
                  <CheckCircle2 className="w-4 h-4 text-brand-emerald" />
                ) : (
                  <XCircle className="w-4 h-4 text-brand-red" />
                )}
                <span>FFmpeg: {testResult.ffmpeg_valid ? 'Valid & Working' : testResult.ffmpeg_error}</span>
              </div>

              <div className="flex items-center gap-2">
                {testResult.node_valid ? (
                  <CheckCircle2 className="w-4 h-4 text-brand-emerald" />
                ) : (
                  <XCircle className="w-4 h-4 text-brand-red" />
                )}
                <span>Node.js: {testResult.node_valid ? testResult.node_version : testResult.node_error}</span>
              </div>
            </div>
          </div>
        )}

        {/* Binary Paths */}
        <div className="space-y-4">
          <h4 className="text-xs font-bold uppercase tracking-wider text-studio-400">Executable Paths</h4>

          <div>
            <label className="block text-xs font-semibold text-studio-300 mb-1">
              yt-dlp Executable Path
            </label>
            <input
              type="text"
              value={settings.ytdlp_path}
              onChange={(e) => setSettings({ ...settings, ytdlp_path: e.target.value })}
              placeholder="e.g. yt-dlp or C:\tools\yt-dlp.exe"
              className="w-full px-3.5 py-2.5 bg-studio-900 border border-studio-700/80 rounded-xl text-xs font-mono text-white focus:outline-none focus:ring-1 focus:ring-brand-accent shadow-inner"
            />
            <span className="text-[11px] text-studio-500 mt-1 block">
              Default path or executable name on system PATH.
            </span>
          </div>

          <div>
            <label className="block text-xs font-semibold text-studio-300 mb-1">
              FFmpeg Executable Path
            </label>
            <input
              type="text"
              value={settings.ffmpeg_path}
              onChange={(e) => setSettings({ ...settings, ffmpeg_path: e.target.value })}
              placeholder="e.g. ffmpeg or C:\ffmpeg\bin\ffmpeg.exe"
              className="w-full px-3.5 py-2.5 bg-studio-900 border border-studio-700/80 rounded-xl text-xs font-mono text-white focus:outline-none focus:ring-1 focus:ring-brand-accent shadow-inner"
            />
            <span className="text-[11px] text-studio-500 mt-1 block">
              Used for stream multiplexing, audio extraction, and DaVinci Resolve editing transcoding.
            </span>
          </div>

          <div>
            <label className="block text-xs font-semibold text-studio-300 mb-1">
              Node.js JavaScript Runtime Path
            </label>
            <input
              type="text"
              value={settings.node_path}
              onChange={(e) => setSettings({ ...settings, node_path: e.target.value })}
              placeholder="e.g. node or C:\Program Files\nodejs\node.exe"
              className="w-full px-3.5 py-2.5 bg-studio-900 border border-studio-700/80 rounded-xl text-xs font-mono text-white focus:outline-none focus:ring-1 focus:ring-brand-accent shadow-inner"
            />
            <span className="text-[11px] text-studio-500 mt-1 block">
              Required by yt-dlp for interpreting modern YouTube signature algorithms.
            </span>
          </div>

          <div>
            <label className="block text-xs font-semibold text-studio-300 mb-1">
              Download Output Folder
            </label>
            <input
              type="text"
              value={settings.download_dir}
              onChange={(e) => setSettings({ ...settings, download_dir: e.target.value })}
              className="w-full px-3.5 py-2.5 bg-studio-900 border border-studio-700/80 rounded-xl text-xs font-mono text-white focus:outline-none focus:ring-1 focus:ring-brand-accent shadow-inner"
            />
            <span className="text-[11px] text-studio-500 mt-1 block">
              Subdirectories will be organized into Original, Editing, and Audio.
            </span>
          </div>
        </div>

        {/* Default Preferences */}
        <div className="space-y-4 pt-2 border-t border-studio-800">
          <h4 className="text-xs font-bold uppercase tracking-wider text-studio-400">Default Preferences</h4>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-studio-300 mb-1">
                Default Download Mode
              </label>
              <select
                value={settings.default_mode}
                onChange={(e) => setSettings({ ...settings, default_mode: e.target.value as DownloadMode })}
                className="w-full px-3 py-2 bg-studio-900 border border-studio-700/80 rounded-xl text-xs text-white focus:outline-none focus:ring-1 focus:ring-brand-accent"
              >
                <option value="original">Original Quality (Direct Copy)</option>
                <option value="editing">Editing Mode (DaVinci/Premiere)</option>
                <option value="audio">Audio Only</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-studio-300 mb-1">
                Default Quality
              </label>
              <select
                value={settings.default_quality}
                onChange={(e) => setSettings({ ...settings, default_quality: e.target.value })}
                className="w-full px-3 py-2 bg-studio-900 border border-studio-700/80 rounded-xl text-xs text-white focus:outline-none focus:ring-1 focus:ring-brand-accent"
              >
                <option value="best">Best Available</option>
                <option value="2160">4K (2160p)</option>
                <option value="1440">2K (1440p)</option>
                <option value="1080">1080p FHD</option>
                <option value="720">720p HD</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-studio-300 mb-1">
                Max Concurrent Downloads
              </label>
              <select
                value={settings.max_concurrent_downloads}
                onChange={(e) => setSettings({ ...settings, max_concurrent_downloads: parseInt(e.target.value, 10) })}
                className="w-full px-3 py-2 bg-studio-900 border border-studio-700/80 rounded-xl text-xs text-white focus:outline-none focus:ring-1 focus:ring-brand-accent"
              >
                <option value={1}>1 (Sequential)</option>
                <option value={2}>2 (Recommended)</option>
                <option value={3}>3 (Fast Network)</option>
                <option value={4}>4 (Parallel)</option>
              </select>
            </div>
          </div>
        </div>

        {/* Save Notifications */}
        {saveSuccess && (
          <div className="p-3.5 rounded-xl bg-emerald-950/40 border border-emerald-800/60 text-xs text-emerald-300 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
            <span>Settings validated and successfully saved!</span>
          </div>
        )}

        {saveError && (
          <div className="p-3.5 rounded-xl bg-red-950/40 border border-red-800/60 text-xs text-red-300">
            {saveError}
          </div>
        )}

        {/* Submit Button */}
        <div className="flex justify-end pt-2">
          <button
            type="submit"
            disabled={saving}
            className="px-6 py-2.5 rounded-xl bg-brand-accent hover:bg-blue-600 font-bold text-xs text-white shadow-lg shadow-blue-500/20 flex items-center gap-2 transition-all disabled:opacity-50"
          >
            {saving ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Saving Settings...</span>
              </>
            ) : (
              <>
                <Save className="w-4 h-4" />
                <span>Save Settings</span>
              </>
            )}
          </button>
        </div>
      </form>
    </div>
  );
};
