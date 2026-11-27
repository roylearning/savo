import React, { useState, useEffect } from 'react';
import {
  Settings as SettingsIcon,
  CheckCircle2,
  XCircle,
  Loader2,
  Cpu,
  Terminal,
  Save,
  RefreshCw,
  Globe,
  Server,
  User,
  Shield,
  HardDrive
} from 'lucide-react';
import { Settings, TestPathsResult, SystemStatus, DownloadMode, AudioFormat, UserSettings, UserProfile, StorageUsage } from '../types';
import { api, getCustomApiEndpoint, setCustomApiEndpoint, getApiBaseUrl, getApiKey, setApiKey } from '../api';

export const SettingsView: React.FC = () => {
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  const [userStorage, setUserStorage] = useState<StorageUsage | null>(null);
  const [userSettings, setUserSettings] = useState<UserSettings | null>(null);
  const [serverSettings, setServerSettings] = useState<Settings | null>(null);

  const [loading, setLoading] = useState(true);
  const [savingUser, setSavingUser] = useState(false);
  const [savingServer, setSavingServer] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<TestPathsResult | null>(null);
  const [systemStatus, setSystemStatus] = useState<SystemStatus | null>(null);

  const [remoteEndpoint, setRemoteEndpoint] = useState<string>(getCustomApiEndpoint() || '');
  const [apiKeyInput, setApiKeyInput] = useState<string>(getApiKey() || '');
  const [testingEndpoint, setTestingEndpoint] = useState(false);
  const [endpointStatus, setEndpointStatus] = useState<{ ok: boolean; message: string } | null>(null);

  const isAdmin = currentUser?.role === 'admin' || !!getApiKey();

  const handleTestAndSaveEndpoint = async () => {
    setTestingEndpoint(true);
    setEndpointStatus(null);
    try {
      const res = await api.checkHealth(remoteEndpoint || undefined, apiKeyInput || undefined);
      if (res.ok) {
        setCustomApiEndpoint(remoteEndpoint);
        setApiKey(apiKeyInput);
        setEndpointStatus({ ok: true, message: 'Successfully connected and verified authentication!' });
        loadData();
      } else {
        setEndpointStatus({ ok: false, message: `Could not connect: ${res.error || 'Server did not respond'}` });
      }
    } catch (e: any) {
      setEndpointStatus({ ok: false, message: e.message || 'Connection failed' });
    } finally {
      setTestingEndpoint(false);
    }
  };

  const handleResetEndpoint = () => {
    setCustomApiEndpoint('');
    setRemoteEndpoint('');
    setApiKey('');
    setApiKeyInput('');
    setEndpointStatus({ ok: true, message: 'Reset to local server default (/api)' });
    setTimeout(() => {
      loadData();
    }, 150);
  };

  const loadData = async () => {
    setLoading(true);
    setSaveError(null);
    try {
      const [meRes, storageRes, uSetRes, statRes] = await Promise.allSettled([
        api.getMe(),
        api.getStorageUsage(),
        api.getUserSettings(),
        api.getSystemStatus()
      ]);

      if (meRes.status === 'fulfilled') setCurrentUser(meRes.value);
      if (storageRes.status === 'fulfilled') setUserStorage(storageRes.value);
      if (uSetRes.status === 'fulfilled') setUserSettings(uSetRes.value);
      if (statRes.status === 'fulfilled') setSystemStatus(statRes.value);

      // Try loading admin/server settings if available
      try {
        const sData = await api.getSettings();
        setServerSettings(sData);
      } catch {
        // Normal user or not admin: serverSettings remains null
      }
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
    if (!serverSettings) return;
    setTesting(true);
    setTestResult(null);
    try {
      const res = await api.testPaths({
        ytdlp_path: serverSettings.ytdlp_path,
        ffmpeg_path: serverSettings.ffmpeg_path,
        node_path: serverSettings.node_path
      });
      setTestResult(res);
    } catch (err: any) {
      setSaveError(err.message || 'Testing failed');
    } finally {
      setTesting(false);
    }
  };

  const handleSaveUserSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userSettings) return;
    setSavingUser(true);
    setSaveSuccess(null);
    setSaveError(null);

    try {
      const updated = await api.updateUserSettings(userSettings);
      setUserSettings(updated);
      setSaveSuccess('Personal preferences successfully saved!');
      setTimeout(() => setSaveSuccess(null), 3500);
    } catch (err: any) {
      setSaveError(err.message || 'Failed to save preferences.');
    } finally {
      setSavingUser(false);
    }
  };

  const handleSaveServerSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!serverSettings) return;
    setSavingServer(true);
    setSaveSuccess(null);
    setSaveError(null);

    try {
      const updated = await api.updateSettings(serverSettings);
      setServerSettings(updated);
      setSaveSuccess('Server engine settings updated successfully!');
      setTimeout(() => setSaveSuccess(null), 3500);
      const stat = await api.getSystemStatus();
      setSystemStatus(stat);
    } catch (err: any) {
      setSaveError(err.message || 'Failed to update server settings.');
    } finally {
      setSavingServer(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center p-12 text-studio-400">
        <Loader2 className="w-6 h-6 animate-spin text-gold-400 mr-2" />
        <span>Loading SAVO configuration...</span>
      </div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      {/* Account & Storage Overview Card */}
      {currentUser && (
        <div className="rounded-2xl glass-panel p-6 border border-gold-500/30 space-y-4 bg-studio-900/40">
          <div className="flex items-center justify-between pb-3 border-b border-studio-800">
            <div className="flex items-center gap-2 text-sm font-bold text-white">
              <User className="w-4 h-4 text-gold-400" />
              <span>User Account Profile</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-xs px-2.5 py-0.5 rounded-full bg-studio-800 text-gold-400 border border-gold-500/30 font-semibold">
                {currentUser.role.toUpperCase()}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
            <div className="p-3.5 rounded-xl bg-studio-900/60 border border-studio-800 space-y-1">
              <span className="text-studio-500 font-medium">Email Account</span>
              <div className="text-studio-200 font-semibold truncate" title={currentUser.email}>
                {currentUser.email}
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-studio-900/60 border border-studio-800 space-y-1">
              <span className="text-studio-500 font-medium">Storage Quota</span>
              <div className="text-studio-200 font-semibold">
                {userStorage ? `${userStorage.storage_used_gb.toFixed(2)} GB / ${userStorage.storage_limit_gb.toFixed(0)} GB` : '10 GB Quota'}
              </div>
              <div className="w-full h-1 bg-studio-800 rounded-full mt-1.5 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-gold-600 to-gold-400 rounded-full"
                  style={{ width: `${Math.min(100, Math.max(2, userStorage?.usage_percentage || 0))}%` }}
                ></div>
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-studio-900/60 border border-studio-800 space-y-1">
              <span className="text-studio-500 font-medium">Active Limits</span>
              <div className="text-studio-200 font-semibold">
                3 Concurrent Jobs • 4 GB Max File
              </div>
              <span className="text-[11px] text-brand-emerald flex items-center gap-1 mt-0.5">
                <CheckCircle2 className="w-3 h-3" /> Generous Tier
              </span>
            </div>
          </div>
        </div>
      )}

      {/* User Preferences Form */}
      {userSettings && (
        <form onSubmit={handleSaveUserSettings} className="rounded-2xl glass-panel p-6 border border-studio-800 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-studio-800">
            <div>
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <SettingsIcon className="w-4 h-4 text-gold-400" />
                <span>Personal Download Preferences</span>
              </h3>
              <p className="text-xs text-studio-400">Configure your default output format and video resolution preference.</p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
            <div>
              <label className="block text-xs font-semibold text-studio-300 mb-1">
                Default Mode
              </label>
              <select
                value={userSettings.default_mode}
                onChange={(e) => setUserSettings({ ...userSettings, default_mode: e.target.value as DownloadMode })}
                className="w-full px-3 py-2 bg-studio-900 border border-studio-700/80 rounded-xl text-xs text-white focus:outline-none focus:ring-1 focus:ring-gold-400"
              >
                <option value="original">Original Quality (Direct Stream)</option>
                <option value="editing">Editing Mode (DaVinci/Premiere)</option>
                <option value="audio">Audio Only</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-studio-300 mb-1">
                Default Video Quality
              </label>
              <select
                value={userSettings.default_quality}
                onChange={(e) => setUserSettings({ ...userSettings, default_quality: e.target.value })}
                className="w-full px-3 py-2 bg-studio-900 border border-studio-700/80 rounded-xl text-xs text-white focus:outline-none focus:ring-1 focus:ring-gold-400"
              >
                <option value="best">Best Available (Source Max)</option>
                <option value="2160">4K (2160p)</option>
                <option value="1440">2K (1440p)</option>
                <option value="1080">1080p FHD</option>
                <option value="720">720p HD</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-studio-300 mb-1">
                Default Audio Format
              </label>
              <select
                value={userSettings.default_audio_format}
                onChange={(e) => setUserSettings({ ...userSettings, default_audio_format: e.target.value as AudioFormat })}
                className="w-full px-3 py-2 bg-studio-900 border border-studio-700/80 rounded-xl text-xs text-white focus:outline-none focus:ring-1 focus:ring-gold-400"
              >
                <option value="mp3">MP3 (320 kbps)</option>
                <option value="m4a">M4A (AAC)</option>
                <option value="wav">WAV (Uncompressed)</option>
              </select>
            </div>
          </div>

          <div className="flex justify-end pt-2">
            <button
              type="submit"
              disabled={savingUser}
              className="px-5 py-2 rounded-xl bg-gold-500 hover:bg-gold-400 font-bold text-xs text-charcoal-950 shadow-md flex items-center gap-1.5 transition-all disabled:opacity-50"
            >
              {savingUser ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              <span>Save Preferences</span>
            </button>
          </div>
        </form>
      )}

      {/* Remote Backend Connection Card */}
      <div className="rounded-2xl glass-panel p-6 border border-studio-800 space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-studio-800">
          <div>
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Globe className="w-4 h-4 text-gold-400" />
              <span>Remote Backend API Endpoint</span>
            </h3>
            <p className="text-xs text-studio-400">
              When using GitHub Pages, point SAVO to your deployed cloud backend server.
            </p>
          </div>
        </div>

        <div className="space-y-3">
          <div>
            <label className="block text-xs font-semibold text-studio-300 mb-1">
              Backend Server URL
            </label>
            <input
              type="text"
              value={remoteEndpoint}
              onChange={(e) => setRemoteEndpoint(e.target.value)}
              placeholder="e.g. https://savo-api.yourdomain.com"
              className="w-full px-3.5 py-2.5 bg-studio-900 border border-studio-700/80 rounded-xl text-xs font-mono text-white focus:outline-none focus:ring-1 focus:ring-gold-400"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-studio-300 mb-1">
              Master Admin API Key (Optional — for server administration only)
            </label>
            <input
              type="password"
              value={apiKeyInput}
              onChange={(e) => setApiKeyInput(e.target.value)}
              placeholder="Leave blank for regular account access"
              className="w-full px-3.5 py-2.5 bg-studio-900 border border-studio-700/80 rounded-xl text-xs font-mono text-white focus:outline-none focus:ring-1 focus:ring-gold-400"
            />
          </div>

          <div className="flex items-center justify-between pt-1">
            <div className="text-xs text-studio-400">
              Active endpoint: <span className="font-mono text-studio-200">{getApiBaseUrl()}</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleResetEndpoint}
                className="px-3 py-1.5 rounded-lg bg-studio-850 hover:bg-studio-800 border border-studio-700 text-xs text-studio-300"
              >
                Reset Default
              </button>
              <button
                type="button"
                onClick={handleTestAndSaveEndpoint}
                disabled={testingEndpoint}
                className="px-4 py-1.5 rounded-lg bg-studio-800 hover:bg-studio-750 border border-gold-500/30 text-xs font-semibold text-gold-300 flex items-center gap-1.5"
              >
                {testingEndpoint && <Loader2 className="w-3 h-3 animate-spin" />}
                <span>Connect & Save</span>
              </button>
            </div>
          </div>

          {endpointStatus && (
            <div className={`p-3 rounded-xl text-xs flex items-center gap-2 ${
              endpointStatus.ok ? 'bg-emerald-950/40 border border-emerald-800/60 text-emerald-300' : 'bg-red-950/40 border border-red-800/60 text-red-300'
            }`}>
              {endpointStatus.ok ? <CheckCircle2 className="w-4 h-4 text-emerald-400" /> : <XCircle className="w-4 h-4 text-red-400" />}
              <span>{endpointStatus.message}</span>
            </div>
          )}
        </div>
      </div>

      {/* Admin Only: Server & Engine Configuration */}
      {isAdmin && serverSettings && (
        <form onSubmit={handleSaveServerSettings} className="rounded-2xl glass-panel p-6 border border-studio-800 space-y-6">
          <div className="flex items-center justify-between pb-4 border-b border-studio-800">
            <div>
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <Server className="w-4 h-4 text-gold-400" />
                <span>Server & Engine Diagnostics (Admin)</span>
              </h3>
              <p className="text-xs text-studio-400">Configure host binary paths, server concurrency limits, and output storage.</p>
            </div>
            <button
              type="button"
              onClick={handleTestPaths}
              disabled={testing}
              className="px-3.5 py-2 rounded-xl bg-studio-800 hover:bg-studio-750 border border-studio-700/60 text-xs font-semibold text-studio-200 flex items-center gap-1.5 transition-all shadow-sm"
            >
              {testing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Terminal className="w-3.5 h-3.5 text-gold-400" />}
              <span>Test Binaries</span>
            </button>
          </div>

          {testResult && (
            <div className="p-4 rounded-xl bg-studio-900 border border-studio-800 space-y-2 text-xs">
              <span className="font-semibold text-studio-200">Binary Validation Results:</span>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                <div className="flex items-center gap-2">
                  {testResult.ytdlp_valid ? <CheckCircle2 className="w-4 h-4 text-emerald-400" /> : <XCircle className="w-4 h-4 text-red-400" />}
                  <span>yt-dlp: {testResult.ytdlp_valid ? testResult.ytdlp_version : testResult.ytdlp_error}</span>
                </div>
                <div className="flex items-center gap-2">
                  {testResult.ffmpeg_valid ? <CheckCircle2 className="w-4 h-4 text-emerald-400" /> : <XCircle className="w-4 h-4 text-red-400" />}
                  <span>FFmpeg: {testResult.ffmpeg_valid ? 'Valid & Working' : testResult.ffmpeg_error}</span>
                </div>
                <div className="flex items-center gap-2">
                  {testResult.node_valid ? <CheckCircle2 className="w-4 h-4 text-emerald-400" /> : <XCircle className="w-4 h-4 text-red-400" />}
                  <span>Node.js: {testResult.node_valid ? testResult.node_version : testResult.node_error}</span>
                </div>
              </div>
            </div>
          )}

          <div className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-studio-300 mb-1">yt-dlp Executable Path</label>
              <input
                type="text"
                value={serverSettings.ytdlp_path}
                onChange={(e) => setServerSettings({ ...serverSettings, ytdlp_path: e.target.value })}
                className="w-full px-3.5 py-2.5 bg-studio-900 border border-studio-700/80 rounded-xl text-xs font-mono text-white focus:outline-none focus:ring-1 focus:ring-gold-400"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-studio-300 mb-1">FFmpeg Binary Path</label>
              <input
                type="text"
                value={serverSettings.ffmpeg_path}
                onChange={(e) => setServerSettings({ ...serverSettings, ffmpeg_path: e.target.value })}
                className="w-full px-3.5 py-2.5 bg-studio-900 border border-studio-700/80 rounded-xl text-xs font-mono text-white focus:outline-none focus:ring-1 focus:ring-gold-400"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-studio-300 mb-1">Download Storage Directory</label>
              <input
                type="text"
                value={serverSettings.download_dir}
                onChange={(e) => setServerSettings({ ...serverSettings, download_dir: e.target.value })}
                className="w-full px-3.5 py-2.5 bg-studio-900 border border-studio-700/80 rounded-xl text-xs font-mono text-white focus:outline-none focus:ring-1 focus:ring-gold-400"
              />
            </div>
          </div>

          <div className="flex justify-end pt-2">
            <button
              type="submit"
              disabled={savingServer}
              className="px-6 py-2.5 rounded-xl bg-gold-500 hover:bg-gold-400 font-bold text-xs text-charcoal-950 shadow-md flex items-center gap-2 transition-all disabled:opacity-50"
            >
              {savingServer ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              <span>Save Server Settings</span>
            </button>
          </div>
        </form>
      )}

      {/* Notifications */}
      {saveSuccess && (
        <div className="p-3.5 rounded-xl bg-emerald-950/40 border border-emerald-800/60 text-xs text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400" />
          <span>{saveSuccess}</span>
        </div>
      )}

      {saveError && (
        <div className="p-3.5 rounded-xl bg-red-950/40 border border-red-800/60 text-xs text-red-300">
          {saveError}
        </div>
      )}
    </div>
  );
};