import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import type {
  AudioFormat,
  DownloadRecord,
  DriveItem,
  MediaMode,
  NavSection,
  SavoSettings,
  ThemePreference,
  VideoFormat,
  VideoMetadata,
  VideoResolution,
} from './types/savo';
import {
  DEFAULT_HERO_BACKDROP,
  DEFAULT_SETTINGS,
} from './data/mockCatalog';
import {
  parseMediaUrl,
} from './utils/mediaParser';
import {
  backendValueToResolution,
  formatSecondsToHMS,
  getSessionToken,
  isTrustedAuthMessageOrigin,
  mapBackendDownloadToRecord,
  mapBackendMetadataToVideo,
  mapBackendUploadToDriveItem,
  resolutionToBackendValue,
  savoApi,
  setSessionToken,
  type AuthConfig,
  type AuthUser,
} from './services/savoApi';
import { useSavoBackend } from './hooks/useSavoBackend';
import {
  formatHashForSection,
  normalizeBackdropIntensity,
  parseSectionFromHash,
  VALID_SECTIONS,
} from './utils/navigation';
import { isValidThemePreference, resolveEffectiveTheme } from './utils/theme';
import { useLiquidGlassPointer } from './utils/liquidGlassPointer';
import { CinematicBackdrop } from './components/CinematicBackdrop';
import { Navbar } from './components/Navbar';
import { AuthModal } from './components/AuthModal';
import { HomeSection } from './components/HomeSection';
import { AnalyzerSection } from './components/AnalyzerSection';
import { ClipCutterSection } from './components/ClipCutterSection';
import { HistorySection } from './components/HistorySection';
import { DriveSection, type SelectedDriveFolder } from './components/DriveSection';
import { SettingsSection } from './components/SettingsSection';

const STORAGE_KEYS = {
  settings: 'savo_proto_settings_v1',
  driveFolder: 'savo_drive_dest_folder_v1',
};

function readStorage<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

const PAGE_FLOW_EASE = [0.22, 1, 0.36, 1] as const;

const pageFlowVariants = {
  enter: (custom: { dir: 1 | -1; reduced: boolean }) =>
    custom.reduced
      ? { opacity: 0 }
      : {
          opacity: 0,
          x: custom.dir * 28,
          scale: 0.992,
          filter: 'blur(5px)',
        },
  center: (custom: { dir: 1 | -1; reduced: boolean }) => ({
    opacity: 1,
    x: 0,
    scale: 1,
    filter: 'blur(0px)',
    transition: {
      duration: custom.reduced ? 0.08 : 0.38,
      ease: PAGE_FLOW_EASE,
    },
  }),
  exit: (custom: { dir: 1 | -1; reduced: boolean }) =>
    custom.reduced
      ? {
          opacity: 0,
          transition: { duration: 0.06, ease: PAGE_FLOW_EASE },
        }
      : {
          opacity: 0,
          x: custom.dir * -22,
          scale: 0.994,
          filter: 'blur(4px)',
          pointerEvents: 'none' as const,
          transition: {
            duration: 0.3,
            ease: PAGE_FLOW_EASE,
          },
        },
};

export default function App() {
  const [navState, setNavState] = useState<{
    section: NavSection;
    dir: 1 | -1;
    count: number;
  }>(() => ({
    section: typeof window !== 'undefined' ? parseSectionFromHash(window.location.hash) : 'home',
    dir: 1,
    count: 0,
  }));
  const activeSection = navState.section;
  const transitionDir = navState.dir;
  const navCount = navState.count;
  const [urlInput, setUrlInput] = useState('');
  const [activeVideo, setActiveVideo] = useState<VideoMetadata | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [settings, setSettings] = useState<SavoSettings>(() => {
    const saved = readStorage<Partial<SavoSettings>>(STORAGE_KEYS.settings, {});
    return {
      ...DEFAULT_SETTINGS,
      ...saved,
      themePreference: isValidThemePreference(saved.themePreference)
        ? saved.themePreference
        : 'default',
      backdropDimness: normalizeBackdropIntensity(saved.backdropDimness),
    };
  });
  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(() =>
    typeof window !== 'undefined' && window.matchMedia
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : true,
  );
  const [systemReduceMotion, setSystemReduceMotion] = useState<boolean>(() =>
    typeof window !== 'undefined' && window.matchMedia
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false,
  );
  const [isSyncingDrive, setIsSyncingDrive] = useState(false);
  const [selectedDriveFolder, setSelectedDriveFolder] = useState<SelectedDriveFolder | null>(() => {
    const saved = readStorage<unknown>(STORAGE_KEYS.driveFolder, null);
    if (
      saved &&
      typeof saved === 'object' &&
      typeof (saved as SelectedDriveFolder).id === 'string' &&
      typeof (saved as SelectedDriveFolder).name === 'string'
    ) {
      return saved as SelectedDriveFolder;
    }
    return null;
  });
  const [toast, setToast] = useState<string | null>(null);
  const [authConfig, setAuthConfig] = useState<AuthConfig | null>(null);
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const authAllowed = authChecked && (!authConfig?.auth_required || Boolean(authUser));

  const urlInputRef = useRef<HTMLInputElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const settingsHydratedRef = useRef(false);
  const pendingLoginOriginRef = useRef<string | null>(null);
  const pendingDriveOriginRef = useRef<string | null>(null);
  const loginPopupPollRef = useRef<number | null>(null);
  const autoBackedUpIdsRef = useRef<Set<string>>(new Set());
  const autoBackupConfigRef = useRef({
    enabled: false,
    connected: false,
    needsReconnect: false,
    selectedFolder: null as SelectedDriveFolder | null,
  });

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2600);
  }, []);

  const startSingleDriveUpload = useCallback(
    async (downloadId: string, kind: 'video' | 'audio' | 'clip', silent = false) => {
      // Honor user's manually selected Drive folder ID verbatim; only auto-route when set to Auto
      const target = selectedDriveFolder
        ? { id: selectedDriveFolder.id, name: selectedDriveFolder.name }
        : await savoApi.ensureGoogleDriveFolder(
            kind === 'audio' ? 'Audio Stems' : kind === 'clip' ? 'Trimmed Clips' : '4K Masters',
            'root',
          );
      await savoApi.startGoogleDriveUpload({
        download_id: downloadId,
        folder_id: target.id,
        folder_name: target.name,
        conflict_mode: 'rename',
      });
      if (!silent) showToast(`Uploading to ${target.name}`);
    },
    [selectedDriveFolder, showToast],
  );

  const backend = useSavoBackend({
    enabled: authAllowed,
    onDownloadCompleted: (data) => {
      setErrorMsg(null);
      showToast('Saved to History');
      const id = typeof data?.id === 'string' ? data.id : null;
      const cfg = autoBackupConfigRef.current;
      if (
        id &&
        cfg.enabled &&
        cfg.connected &&
        !cfg.needsReconnect &&
        !autoBackedUpIdsRef.current.has(id)
      ) {
        autoBackedUpIdsRef.current.add(id);
        const outPath = typeof data?.output_path === 'string' ? data.output_path.toLowerCase() : '';
        const inferredKind: 'video' | 'audio' | 'clip' = outPath.includes('\\audio\\') || outPath.includes('/audio/')
          ? 'audio'
          : outPath.includes('\\clips\\') || outPath.includes('/clips/') || outPath.includes('[clip-')
            ? 'clip'
            : 'video';
        void startSingleDriveUpload(id, inferredKind, true).catch(() => {
          // Keep user notified cleanly without blocking download completion
          autoBackedUpIdsRef.current.delete(id);
        });
      }
    },
    onDownloadFailed: (msg) => {
      const concise = msg.replace(/\s+/g, ' ').trim();
      setErrorMsg(concise.length > 260 ? `${concise.slice(0, 260)}...` : concise);
      showToast(`Download failed: ${concise.slice(0, 80)}`);
    },
    onDownloadCancelled: () => showToast('Download cancelled'),
    onDriveCompleted: () => showToast('Uploaded to Google Drive'),
    onDriveFailed: (msg) => showToast(msg.slice(0, 80)),
  });

  autoBackupConfigRef.current = {
    enabled: settings.autoSyncDrive,
    connected: Boolean(backend.driveStatus?.connected),
    needsReconnect: Boolean(backend.driveStatus?.needs_reconnect),
    selectedFolder: selectedDriveFolder,
  };

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEYS.driveFolder, JSON.stringify(selectedDriveFolder));
    } catch {
      // Ignore quota errors
    }
  }, [selectedDriveFolder]);

  // Latest Google Drive upload record per download_id (prevents duplicate uploads & drives History icon state)
  const driveUploadsByDownloadId = useMemo(() => {
    const map = new Map<string, (typeof backend.driveUploads)[number]>();
    for (const u of backend.driveUploads) {
      if (!u.download_id) continue;
      const prev = map.get(u.download_id);
      if (!prev) {
        map.set(u.download_id, u);
      } else if (u.status === 'completed' && prev.status !== 'completed') {
        map.set(u.download_id, u);
      } else if (
        (u.status === 'uploading' || u.status === 'queued') &&
        prev.status !== 'completed'
      ) {
        map.set(u.download_id, u);
      }
    }
    return map;
  }, [backend.driveUploads]);

  const syncedDownloadIds = useMemo(() => {
    const set = new Set<string>();
    for (const u of backend.driveUploads) {
      if (u.status === 'completed' && u.download_id) {
        set.add(u.download_id);
      }
    }
    return set;
  }, [backend.driveUploads]);

  const history = useMemo<DownloadRecord[]>(
    () =>
      backend.historyItems
        .filter((item) => item.status === 'completed')
        .map((item) => mapBackendDownloadToRecord(item, syncedDownloadIds)),
    [backend.historyItems, syncedDownloadIds],
  );

  const driveItems = useMemo<DriveItem[]>(() => {
    const historyById = new Map(history.map((h) => [h.id, h]));
    return backend.driveUploads
      .filter((u) => u.status === 'completed')
      .map((u) => mapBackendUploadToDriveItem(u, historyById));
  }, [backend.driveUploads, history]);

  const downloadState = useMemo(
    () => ({
      status: backend.activeDownload.status,
      progress: backend.activeDownload.progress,
      label: backend.activeDownload.label,
    }),
    [backend.activeDownload],
  );

  // Bootstrap auth state: fetch public capability flags and current session
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const cfg = await savoApi.getAuthConfig();
        if (cancelled) return;
        setAuthConfig(cfg);
        const shouldProbeMe = cfg.local_auto_auth || Boolean(getSessionToken()) || cfg.auth_required;
        if (shouldProbeMe) {
          try {
            const me = await savoApi.getMe();
            if (!cancelled) {
              setAuthUser(me);
              setSessionExpired(false);
              setAuthError(null);
            }
          } catch {
            if (!cancelled) {
              setSessionToken(null);
              setAuthUser(null);
              if (cfg.auth_required) {
                setAuthModalOpen(true);
              }
            }
          }
        }
      } catch {
        // Backend offline or unreachable: keep UI interactive in local fallback mode
        if (!cancelled) {
          setAuthConfig({
            public_mode: false,
            auth_required: false,
            local_auto_auth: false,
            google_login_enabled: false,
          });
        }
      } finally {
        if (!cancelled) setAuthChecked(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // React to 401 responses on protected endpoints
  useEffect(() => {
    const onUnauthorized = () => {
      setSessionToken(null);
      setAuthUser(null);
      setSessionExpired(true);
      setAuthError(null);
      setAuthModalOpen(true);
      settingsHydratedRef.current = false;
    };
    window.addEventListener('savo:unauthorized', onUnauthorized);
    return () => window.removeEventListener('savo:unauthorized', onUnauthorized);
  }, []);

  // Hydrate server-backed defaults once backend is reachable (preserves local UI theme prefs)
  useEffect(() => {
    if (!authAllowed || !backend.backendOnline || settingsHydratedRef.current) return;
    settingsHydratedRef.current = true;
    Promise.all([
      savoApi.getUserSettings().catch(() => null),
      savoApi.getSettings().catch(() => null),
    ]).then(([userCfg, sysCfg]) => {
      setSettings((prev) => {
        const next: SavoSettings = { ...prev };
        if (userCfg?.default_quality) {
          next.defaultResolution = backendValueToResolution(userCfg.default_quality);
        }
        if (userCfg?.default_audio_format) {
          const af = userCfg.default_audio_format.toUpperCase();
          if (af === 'FLAC' || af === 'WAV' || af === 'M4A' || af === 'MP3') {
            next.defaultAudioFormat = af;
          }
        }
        if (sysCfg?.download_dir) {
          next.downloadDirectory = sysCfg.download_dir;
        }
        return next;
      });
    });
  }, [authAllowed, backend.backendOnline]);

  // Listen for OAuth popup completion callbacks (Google Drive & Google Login)
  useEffect(() => {
    const onMessage = (evt: MessageEvent) => {
      const data = evt.data as {
        type?: string;
        success?: boolean;
        google_email?: string;
        error?: string;
        token?: string;
        user?: AuthUser;
      } | null;
      if (!data) return;

      if (data.type === 'savo_gdrive_oauth') {
        if (!isTrustedAuthMessageOrigin(evt.origin, pendingDriveOriginRef.current)) return;
        pendingDriveOriginRef.current = null;
        if (data.success) {
          void backend.refreshDrive();
          showToast(data.google_email ? `Connected ${data.google_email}` : 'Google Drive connected');
        } else if (data.error) {
          showToast(`Drive auth failed: ${data.error}`);
        }
      } else if (data.type === 'savo_google_login') {
        if (!isTrustedAuthMessageOrigin(evt.origin, pendingLoginOriginRef.current)) return;
        pendingLoginOriginRef.current = null;
        if (loginPopupPollRef.current) {
          window.clearInterval(loginPopupPollRef.current);
          loginPopupPollRef.current = null;
        }
        if (data.success && data.token && data.user) {
          setSessionToken(data.token);
          setAuthUser(data.user);
          setSessionExpired(false);
          setAuthError(null);
          setAuthModalOpen(false);
          settingsHydratedRef.current = false;
          void backend.refreshAll();
          showToast(`Signed in as ${data.user.display_name || data.user.email}`);
        } else if (data.error) {
          setAuthError(data.error);
        }
      }
    };
    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
      if (loginPopupPollRef.current) {
        window.clearInterval(loginPopupPollRef.current);
        loginPopupPollRef.current = null;
      }
    };
  }, [backend.refreshDrive, backend.refreshAll, showToast]);

  const handleStartGoogleLogin = useCallback(async () => {
    setAuthError(null);
    const res = await savoApi.startGoogleLogin();
    try {
      pendingLoginOriginRef.current = new URL(res.redirect_uri).origin;
    } catch {
      pendingLoginOriginRef.current = null;
    }
    const popup = window.open(res.auth_url, 'savo_google_login', 'width=520,height=660');
    if (!popup) {
      throw new Error('Popup blocked. Allow popups for this site and try again.');
    }
    // Fallback sync if popup closes after setting the session cookie without delivering postMessage
    if (loginPopupPollRef.current) {
      window.clearInterval(loginPopupPollRef.current);
    }
    loginPopupPollRef.current = window.setInterval(() => {
      if (!popup.closed) return;
      if (loginPopupPollRef.current) {
        window.clearInterval(loginPopupPollRef.current);
        loginPopupPollRef.current = null;
      }
      void savoApi
        .getMe()
        .then((me) => {
          if (me && me.id !== 'local') {
            setAuthUser(me);
            setSessionExpired(false);
            setAuthError(null);
            setAuthModalOpen(false);
            settingsHydratedRef.current = false;
            void backend.refreshAll();
            showToast(`Signed in as ${me.display_name || me.email}`);
          }
        })
        .catch(() => {});
    }, 500);
  }, [backend.refreshAll, showToast]);

  const handleAuthenticated = useCallback(
    (user: AuthUser, token: string) => {
      setSessionToken(token);
      setAuthUser(user);
      setSessionExpired(false);
      setAuthError(null);
      setAuthModalOpen(false);
      settingsHydratedRef.current = false;
      void backend.refreshAll();
      showToast(`Signed in as ${user.display_name || user.email}`);
    },
    [backend.refreshAll, showToast],
  );

  const handleLogout = useCallback(async () => {
    try {
      await savoApi.logout();
    } catch {
      // Ignore network errors while clearing local session
    }
    setSessionToken(null);
    setAuthUser(null);
    setSessionExpired(false);
    setAuthError(null);
    setActiveVideo(null);
    setUrlInput('');
    settingsHydratedRef.current = false;
    backend.setActiveDownload({ id: null, status: 'idle', progress: 0, label: '' });
    if (authConfig?.auth_required) {
      setAuthModalOpen(true);
    }
    showToast('Signed out');
  }, [authConfig?.auth_required, backend.setActiveDownload, showToast]);

  const commitSection = useCallback((next: NavSection) => {
    setNavState((prev) => {
      if (prev.section === next) return prev;
      const prevIdx = VALID_SECTIONS.indexOf(prev.section);
      const nextIdx = VALID_SECTIONS.indexOf(next);
      return {
        section: next,
        dir: nextIdx >= prevIdx ? 1 : -1,
        count: prev.count + 1,
      };
    });
  }, []);

  // Sync browser back & forward navigation via hash history
  useEffect(() => {
    const onHashOrPop = () => {
      const next = parseSectionFromHash(window.location.hash);
      commitSection(next);
    };
    window.addEventListener('popstate', onHashOrPop);
    window.addEventListener('hashchange', onHashOrPop);
    return () => {
      window.removeEventListener('popstate', onHashOrPop);
      window.removeEventListener('hashchange', onHashOrPop);
    };
  }, [commitSection]);

  const navigateTo = useCallback(
    (section: NavSection) => {
      commitSection(section);
      const targetHash = formatHashForSection(section);
      if (window.location.hash !== targetHash) {
        window.history.pushState({ section }, '', targetHash);
      }
      window.scrollTo({ top: 0, behavior: 'auto' });
    },
    [commitSection],
  );

  // Listen live to operating system appearance & reduced motion preferences
  useEffect(() => {
    if (!window.matchMedia) return;
    const darkMql = window.matchMedia('(prefers-color-scheme: dark)');
    const motionMql = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onDark = (e: MediaQueryListEvent) => setSystemPrefersDark(e.matches);
    const onMotion = (e: MediaQueryListEvent) => setSystemReduceMotion(e.matches);
    setSystemPrefersDark(darkMql.matches);
    setSystemReduceMotion(motionMql.matches);
    darkMql.addEventListener('change', onDark);
    motionMql.addEventListener('change', onMotion);
    return () => {
      darkMql.removeEventListener('change', onDark);
      motionMql.removeEventListener('change', onMotion);
    };
  }, []);

  const resolvedTheme = useMemo(
    () => resolveEffectiveTheme(settings.themePreference, systemPrefersDark),
    [settings.themePreference, systemPrefersDark],
  );

  const effectiveReduceMotion = settings.reduceMotion || systemReduceMotion;
  useLiquidGlassPointer(!effectiveReduceMotion);

  // Apply resolved theme, functional backdrop intensity & reduced motion globally on <html>
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', resolvedTheme === 'dark');
    root.style.colorScheme = resolvedTheme;
    root.setAttribute('data-backdrop', settings.backdropDimness);
    root.classList.toggle('reduced-motion', effectiveReduceMotion);
  }, [resolvedTheme, settings.backdropDimness, effectiveReduceMotion]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEYS.settings, JSON.stringify(settings));
    } catch {
      // Ignore quota errors
    }
  }, [settings]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  const handleThemeChange = useCallback(
    (next: ThemePreference) => {
      setSettings((prev) => ({ ...prev, themePreference: next }));
      const label =
        next === 'default'
          ? 'System default'
          : `${next === 'light' ? 'Light' : 'Dark'} mode`;
      showToast(label);
    },
    [showToast],
  );

  const handleAnalyze = useCallback(
    async (overrideUrl?: string) => {
      const target = overrideUrl ?? urlInput;
      const parsed = parseMediaUrl(target);
      if (!parsed.valid) {
        setErrorMsg(parsed.reason ?? 'Enter a valid video URL.');
        return;
      }

      setErrorMsg(null);
      setIsAnalyzing(true);
      backend.setActiveDownload({ id: null, status: 'idle', progress: 0, label: '' });

      try {
        const meta = await savoApi.analyzeUrl(parsed.normalizedUrl);
        const mapped = mapBackendMetadataToVideo(meta);
        setActiveVideo(mapped);
        showToast(`${mapped.platformName} metadata loaded`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to analyze URL.';
        setErrorMsg(msg);
      } finally {
        setIsAnalyzing(false);
      }
    },
    [urlInput, backend.setActiveDownload, showToast],
  );

  const handleClear = useCallback(() => {
    setUrlInput('');
    setActiveVideo(null);
    setErrorMsg(null);
    backend.setActiveDownload({ id: null, status: 'idle', progress: 0, label: '' });
    urlInputRef.current?.focus();
  }, [backend.setActiveDownload]);

  const handleStartDownload = useCallback(
    async (params: {
      video: VideoMetadata;
      mode: MediaMode;
      resolution: VideoResolution;
      format: VideoFormat | AudioFormat;
      sizeMB: number;
    }) => {
      const label =
        params.mode === 'video'
          ? `Queueing ${params.resolution} ${params.format}...`
          : `Queueing ${params.format}...`;

      setErrorMsg(null);
      backend.setActiveDownload({ id: null, status: 'downloading', stage: 'queued', progress: 0, label });

      try {
        const created = await savoApi.createDownload({
          url: params.video.url,
          title: params.video.title,
          uploader: params.video.channel,
          duration: params.video.durationSec || null,
          thumbnail: params.video.thumbnail,
          selected_quality: params.mode === 'audio' ? 'audio' : resolutionToBackendValue(params.resolution),
          download_mode: params.mode === 'audio' ? 'audio' : 'original',
          audio_format: params.mode === 'audio' ? params.format.toLowerCase() : undefined,
          video_format: params.mode === 'video' ? params.format.toLowerCase() : undefined,
        });
        backend.setActiveDownload({
          id: created.id,
          status: 'downloading',
          stage: created.stage || 'queued',
          progress: Math.max(0, Math.round(created.progress_percent ?? 0)),
          label: created.stage === 'downloading' ? 'Downloading...' : 'Queued',
        });
        showToast('Download queued');
        void backend.refreshQueue();
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to start download.';
        backend.setActiveDownload({ id: null, status: 'idle', stage: 'failed', progress: 0, label: '' });
        setErrorMsg(msg);
        showToast(msg);
      }
    },
    [backend.setActiveDownload, backend.refreshQueue, showToast],
  );

  const handleExportClip = useCallback(
    async (params: {
      video: VideoMetadata;
      startSec: number;
      endSec: number;
      resolution: VideoResolution;
      format: VideoFormat;
      sizeMB: number;
    }) => {
      const startTime = formatSecondsToHMS(params.startSec);
      const endTime = formatSecondsToHMS(params.endSec);
      const payload = {
        url: params.video.url,
        title: params.video.title,
        uploader: params.video.channel,
        duration: params.video.durationSec || null,
        thumbnail: params.video.thumbnail,
        start_time: startTime,
        end_time: endTime,
        media_type: 'video' as const,
        cut_mode: 'frame_accurate' as const,
        export_mode: 'original' as const,
        output_format: params.format.toLowerCase(),
        selected_quality: resolutionToBackendValue(params.resolution),
      };

      try {
        const validation = await savoApi.validateClip(payload);
        if (!validation.is_valid) {
          showToast(validation.validation_error || 'Invalid clip range.');
          return false;
        }
        await savoApi.cutClip(payload);
        showToast(`Clip queued (${startTime} – ${endTime})`);
        void backend.refreshQueue();
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to queue clip export.';
        showToast(msg);
        return false;
      }
    },
    [backend.refreshQueue, showToast],
  );

  const handleReopenFromHistory = useCallback(
    (record: DownloadRecord) => {
      setUrlInput(record.url);
      backend.setActiveDownload({ id: null, status: 'idle', progress: 0, label: '' });
      navigateTo('home');
      void handleAnalyze(record.url);
    },
    [navigateTo, backend.setActiveDownload, handleAnalyze],
  );

  const handleDeleteHistory = useCallback(
    async (id: string) => {
      try {
        await savoApi.deleteHistoryItem(id, false);
        await backend.refreshHistory();
        showToast('Removed');
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to delete item.';
        showToast(msg);
      }
    },
    [backend.refreshHistory, showToast],
  );

  const handleCopyLink = useCallback(
    async (url: string) => {
      try {
        await navigator.clipboard.writeText(url);
      } catch {
        // Fallback silently in sandbox
      }
      showToast('Link copied');
    },
    [showToast],
  );

  const pendingSyncCount = useMemo(
    () => history.filter((h) => h.status === 'completed').length,
    [history],
  );

  const handleConnectDrive = useCallback(async () => {
    try {
      const oauth = await savoApi.startGoogleDriveOAuth();
      try {
        pendingDriveOriginRef.current = new URL(oauth.redirect_uri).origin;
      } catch {
        pendingDriveOriginRef.current = null;
      }
      window.open(oauth.auth_url, 'savo_gdrive_oauth', 'width=520,height=660');
      showToast('Complete Google sign-in in the popup window');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google Drive OAuth is not configured.';
      showToast(msg);
    }
  }, [showToast]);

  const handleDisconnectDrive = useCallback(async () => {
    try {
      await savoApi.disconnectGoogleDrive();
      await backend.refreshDrive();
      showToast('Google Drive disconnected');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to disconnect Google Drive.';
      showToast(msg);
    }
  }, [backend.refreshDrive, showToast]);

  const handleRetryDriveUpload = useCallback(
    async (uploadId: string) => {
      try {
        await savoApi.retryGoogleDriveUpload(uploadId);
        await backend.refreshDrive();
        showToast('Retrying Google Drive upload');
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Retry failed.';
        showToast(msg);
      }
    },
    [backend.refreshDrive, showToast],
  );

  const handleUploadHistoryItem = useCallback(
    async (record: DownloadRecord, existingUpload?: (typeof backend.driveUploads)[number]) => {
      if (existingUpload?.status === 'completed' || record.status === 'synced') {
        if (existingUpload?.web_view_link) {
          window.open(existingUpload.web_view_link, '_blank', 'noopener,noreferrer');
        } else {
          showToast('Already uploaded to Google Drive');
        }
        return;
      }
      if (existingUpload?.status === 'uploading' || existingUpload?.status === 'queued') {
        return;
      }

      if (!backend.driveStatus?.connected || backend.driveStatus?.needs_reconnect) {
        await handleConnectDrive();
        return;
      }

      if (existingUpload && (existingUpload.status === 'failed' || existingUpload.status === 'cancelled')) {
        await handleRetryDriveUpload(existingUpload.id);
        return;
      }

      try {
        await startSingleDriveUpload(record.id, record.kind, false);
        await backend.refreshDrive();
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Google Drive upload failed.';
        showToast(msg);
      }
    },
    [
      backend.driveStatus,
      backend.refreshDrive,
      handleConnectDrive,
      handleRetryDriveUpload,
      startSingleDriveUpload,
      showToast,
    ],
  );

  const handleSyncPending = useCallback(async () => {
    if (isSyncingDrive || pendingSyncCount === 0) return;

    if (!backend.driveStatus?.connected || backend.driveStatus?.needs_reconnect) {
      await handleConnectDrive();
      return;
    }

    setIsSyncingDrive(true);
    const unsynced = history.filter((h) => {
      if (h.status !== 'completed') return false;
      const existing = driveUploadsByDownloadId.get(h.id);
      return !existing || existing.status === 'failed' || existing.status === 'cancelled';
    });
    let started = 0;

    try {
      for (const rec of unsynced) {
        try {
          await startSingleDriveUpload(rec.id, rec.kind, true);
          started += 1;
        } catch {
          // Continue queuing remaining items
        }
      }
      await backend.refreshDrive();
      showToast(started > 0 ? `Uploading ${started} to Drive` : 'No files could be queued');
    } finally {
      setIsSyncingDrive(false);
    }
  }, [
    isSyncingDrive,
    pendingSyncCount,
    backend.driveStatus,
    backend.refreshDrive,
    driveUploadsByDownloadId,
    handleConnectDrive,
    startSingleDriveUpload,
    history,
    showToast,
  ]);

  const handleUpdateSettings = useCallback((patch: Partial<SavoSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));

    if (patch.defaultResolution || patch.defaultAudioFormat) {
      void savoApi
        .updateUserSettings({
          ...(patch.defaultResolution
            ? { default_quality: resolutionToBackendValue(patch.defaultResolution) }
            : {}),
          ...(patch.defaultAudioFormat
            ? { default_audio_format: patch.defaultAudioFormat.toLowerCase() }
            : {}),
        })
        .catch(() => {});
    }

    if (patch.downloadDirectory) {
      void savoApi
        .updateSettings({ download_dir: patch.downloadDirectory })
        .catch(() => {});
    }
  }, []);

  const handleClearHistory = useCallback(async () => {
    try {
      const res = await savoApi.clearHistory();
      await backend.refreshHistory();
      showToast(`Cleared ${res.deleted_count} item${res.deleted_count === 1 ? '' : 's'}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to clear history.';
      showToast(msg);
    }
  }, [backend.refreshHistory, showToast]);

  const backdropSrc = activeVideo ? activeVideo.thumbnail : DEFAULT_HERO_BACKDROP;
  const backdropAccent = activeVideo?.backdropAccent ?? 'rgba(56, 189, 248, 0.14)';

  return (
    <MotionConfig reducedMotion={effectiveReduceMotion ? 'always' : 'user'}>
      <div
        className="relative min-h-screen w-full overflow-x-clip"
        style={{ color: 'var(--savo-ink)' }}
        data-section={activeSection}
        data-theme-pref={settings.themePreference}
        data-theme-resolved={resolvedTheme}
        data-backdrop={settings.backdropDimness}
        data-reduce-motion={effectiveReduceMotion ? 'true' : 'false'}
        data-prism={settings.enable3DPrism ? 'on' : 'off'}
      >
        <CinematicBackdrop
          imageUrl={backdropSrc}
          dimness={settings.backdropDimness}
          reduceMotion={effectiveReduceMotion}
          theme={resolvedTheme}
          accentColor={backdropAccent}
        />

        <div className="relative z-10 flex min-h-screen flex-col">
          <Navbar
            activeSection={activeSection}
            onNavigate={navigateTo}
            themePreference={settings.themePreference}
            resolvedTheme={resolvedTheme}
            onThemeChange={handleThemeChange}
            reduceMotion={effectiveReduceMotion}
            user={authUser}
            authRequired={Boolean(authConfig?.auth_required)}
            showSignIn={Boolean(authConfig?.auth_required || authConfig?.google_login_enabled)}
            onOpenAuth={() => {
              setAuthError(null);
              setAuthModalOpen(true);
            }}
            onLogout={() => {
              void handleLogout();
            }}
          />

          <AnimatePresence initial={false}>
            {!effectiveReduceMotion && navCount > 0 && (
              <motion.div
                key={`flow-${activeSection}-${navCount}`}
                aria-hidden="true"
                className="savo-page-flow-wave pointer-events-none fixed inset-0 z-30"
                initial={{ x: transitionDir > 0 ? '-100%' : '100%', opacity: 0 }}
                animate={{
                  x: transitionDir > 0 ? '100%' : '-100%',
                  opacity: [0, 0.82, 0],
                }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.52, ease: PAGE_FLOW_EASE }}
              />
            )}
          </AnimatePresence>

          <main className="relative flex-1 overflow-x-clip">
            <AnimatePresence
              mode="popLayout"
              initial={false}
              custom={{ dir: transitionDir, reduced: effectiveReduceMotion }}
            >
              <motion.div
                key={activeSection}
                custom={{ dir: transitionDir, reduced: effectiveReduceMotion }}
                variants={pageFlowVariants}
                initial="enter"
                animate="center"
                exit="exit"
                style={{ transformOrigin: '50% 0%' }}
                className="w-full will-change-[opacity,transform,filter]"
              >
                {activeSection === 'home' && (
                  <HomeSection
                    urlInput={urlInput}
                    onUrlChange={(val) => {
                      setUrlInput(val);
                      if (errorMsg) setErrorMsg(null);
                    }}
                    urlInputRef={urlInputRef}
                    activeVideo={activeVideo}
                    isAnalyzing={isAnalyzing}
                    errorMsg={errorMsg}
                    onAnalyze={handleAnalyze}
                    onClear={handleClear}
                    onStartDownload={handleStartDownload}
                    downloadState={downloadState}
                    settings={settings}
                    resolvedTheme={resolvedTheme}
                    effectiveReduceMotion={effectiveReduceMotion}
                    onOpenAnalyzer={() => navigateTo('analyzer')}
                    onOpenCutter={() => navigateTo('cutter')}
                  />
                )}

                {activeSection === 'analyzer' && (
                  <AnalyzerSection
                    activeVideo={activeVideo}
                    reduceMotion={effectiveReduceMotion}
                    onSelectVideo={(video) => {
                      setActiveVideo(video);
                      setUrlInput(video.url);
                    }}
                    onSendToCutter={() => navigateTo('cutter')}
                    onSendToHome={() => navigateTo('home')}
                  />
                )}

                {activeSection === 'cutter' && (
                  <ClipCutterSection
                    activeVideo={activeVideo}
                    reduceMotion={effectiveReduceMotion}
                    historyVersion={history.length}
                    onExportClip={handleExportClip}
                    onActualDurationDetected={(videoId, actualDurationSec) => {
                      setActiveVideo((prev) =>
                        prev && prev.id === videoId && Math.abs(prev.durationSec - actualDurationSec) > 1
                          ? { ...prev, durationSec: actualDurationSec }
                          : prev,
                      );
                    }}
                  />
                )}

                {activeSection === 'history' && (
                  <HistorySection
                    records={history}
                    driveUploadsByDownloadId={driveUploadsByDownloadId}
                    reduceMotion={effectiveReduceMotion}
                    onReopen={handleReopenFromHistory}
                    onDelete={handleDeleteHistory}
                    onCopyLink={handleCopyLink}
                    onUploadToDrive={handleUploadHistoryItem}
                    onGoHome={() => navigateTo('home')}
                  />
                )}

                {activeSection === 'drive' && (
                  <DriveSection
                    items={driveItems}
                    driveStatus={backend.driveStatus}
                    driveUploads={backend.driveUploads}
                    reduceMotion={effectiveReduceMotion}
                    pendingSyncCount={pendingSyncCount}
                    autoSync={settings.autoSyncDrive}
                    selectedFolder={selectedDriveFolder}
                    onChangeSelectedFolder={setSelectedDriveFolder}
                    onToggleAutoSync={() =>
                      handleUpdateSettings({ autoSyncDrive: !settings.autoSyncDrive })
                    }
                    onSyncPending={handleSyncPending}
                    onConnectDrive={handleConnectDrive}
                    onDisconnectDrive={handleDisconnectDrive}
                    onRetryUpload={handleRetryDriveUpload}
                    isSyncing={isSyncingDrive}
                  />
                )}

                {activeSection === 'settings' && (
                  <SettingsSection
                    settings={settings}
                    resolvedTheme={resolvedTheme}
                    systemReduceMotion={systemReduceMotion}
                    effectiveReduceMotion={effectiveReduceMotion}
                    onUpdate={handleUpdateSettings}
                    onClearHistory={handleClearHistory}
                    historyCount={history.length}
                  />
                )}
              </motion.div>
            </AnimatePresence>
          </main>

          <footer
            className="mx-auto flex w-full max-w-[1440px] flex-col items-start justify-between gap-2 px-4 py-5 text-xs sm:flex-row sm:items-center sm:px-8 lg:px-12"
            style={{
              borderTop: '1px solid var(--savo-divider)',
              color: 'var(--savo-ink-muted)',
            }}
          >
            <span>SAVO Prototype</span>
            <span>Simulated media preview</span>
          </footer>
        </div>

        <AuthModal
          open={authModalOpen}
          dismissible={!authConfig?.auth_required || Boolean(authUser)}
          googleLoginEnabled={Boolean(authConfig?.google_login_enabled)}
          sessionExpired={sessionExpired}
          externalError={authError}
          onClose={() => setAuthModalOpen(false)}
          onAuthenticated={handleAuthenticated}
          onStartGoogleLogin={handleStartGoogleLogin}
        />

        <AnimatePresence>
          {toast && (
            <motion.div
              role="status"
              aria-live="polite"
              initial={effectiveReduceMotion ? { opacity: 0 } : { opacity: 0, y: 12 }}
              animate={effectiveReduceMotion ? { opacity: 1 } : { opacity: 1, y: 0 }}
              exit={effectiveReduceMotion ? { opacity: 0 } : { opacity: 0, y: 8 }}
              transition={{ duration: effectiveReduceMotion ? 0.08 : 0.2 }}
              className="savo-panel-soft savo-lg-track fixed bottom-6 right-6 z-50 rounded-2xl px-4 py-2.5 text-xs font-medium"
              style={{ color: 'var(--savo-ink)' }}
            >
              {toast}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </MotionConfig>
  );
}
