import {
  DEFAULT_SETTINGS,
  applyBreakAction,
  createInitialState,
  onLocalActive,
  tickEyeState,
  type BreakActionType,
  type EyeState,
  type UserSettings,
} from '@anti-eye/shared';

export interface LanSyncStatus {
  localIps: string[];
  peerIp: string | null;
  manualPeerIp: string;
}

export interface DesktopSnapshot {
  state: EyeState;
  settings: UserSettings;
  desktop: {
    autoLaunch: boolean;
    trayLowMemoryMode: boolean;
    manualGameMode: boolean;
  };
  lanSync?: LanSyncStatus;
}

export interface AndroidGuardHealth {
  notificationsGranted: boolean;
  ignoringBatteryOptimizations: boolean;
  overlayGranted: boolean;
  manufacturer: string;
}

export type DesktopSoundKind = 'pre_break' | 'rest_start' | 'rest_complete' | 'break_due';

export interface AppUpdateInfo {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  releaseNotes: string;
  downloadUrl: string | null;
  assetName: string | null;
  assetSize: number;
  htmlUrl: string;
  publishedAt: string | null;
  error?: string;
}

export interface AppUpdateProgress {
  status: 'downloading' | 'installing' | 'error';
  percent: number;
  downloadedBytes: number;
  totalBytes: number;
  message?: string;
}

export interface AntiEyeDesktopApi {
  getSnapshot: () => Promise<DesktopSnapshot>;
  performAction: (action: BreakActionType, snoozeSec?: number) => Promise<{ state: EyeState; settings: UserSettings }>;
  updateSettings: (patch: Partial<UserSettings>) => Promise<{ state: EyeState; settings: UserSettings }>;
  setManualGameMode: (enabled: boolean) => Promise<boolean>;
  setAutoLaunch: (enabled: boolean) => Promise<boolean>;
  setTrayLowMemoryMode: (enabled: boolean) => Promise<boolean>;
  testSound: () => Promise<boolean>;
  getVersion?: () => Promise<string>;
  checkUpdate?: () => Promise<AppUpdateInfo>;
  installUpdate?: (downloadUrl: string, assetName: string) => Promise<{ ok: boolean; error?: string }>;
  openExternal?: (url: string) => Promise<boolean>;
  setManualPeerIp?: (ip: string) => Promise<string>;
  pingLanSync?: () => Promise<boolean>;
  onUpdateProgress?: (cb: (ev: AppUpdateProgress) => void) => () => void;
  onStateUpdate: (cb: (snap: DesktopSnapshot) => void) => () => void;
  onSoundCue: (cb: (kind: DesktopSoundKind) => void) => () => void;
}

interface CapacitorEyeGuardPlugin {
  ensureStarted: () => Promise<{ state: EyeState; settings: UserSettings; lanSync?: LanSyncStatus }>;
  getSnapshot: () => Promise<{ state: EyeState; settings: UserSettings; lanSync?: LanSyncStatus }>;
  performAction: (args: { action: BreakActionType; snoozeSec?: number }) => Promise<void>;
  updateSettings: (args: { patch: Partial<UserSettings> }) => Promise<void>;
  getGuardHealth: () => Promise<AndroidGuardHealth>;
  openBatterySettings: () => Promise<void>;
  openNotificationSettings: () => Promise<void>;
  openOverlaySettings: () => Promise<void>;
  testSound: () => Promise<void>;
  previewBubble: () => Promise<{ shown: boolean }>;
  getAppVersion?: () => Promise<{ versionName: string }>;
  checkForUpdate?: () => Promise<AppUpdateInfo>;
  downloadAndInstallUpdate?: (args: {
    downloadUrl: string;
    assetName: string;
  }) => Promise<{ ok: boolean; needsInstallPermission?: boolean; error?: string }>;
  openExternalUrl?: (args: { url: string }) => Promise<void>;
  setManualPeerIp?: (args: { ip: string }) => Promise<{ manualPeerIp: string }>;
  pingLanSync?: () => Promise<void>;
  addListener?: (
    event: 'stateUpdate' | 'updateProgress',
    cb: (data: any) => void,
  ) => Promise<{ remove: () => void }> | { remove: () => void };
}

declare global {
  interface Window {
    antiEyeDesktop?: AntiEyeDesktopApi;
    Capacitor?: {
      isNativePlatform?: () => boolean;
      Plugins?: {
        EyeGuard?: CapacitorEyeGuardPlugin;
      };
    };
  }
}

export function isElectronDesktop(): boolean {
  return typeof window !== 'undefined' && Boolean(window.antiEyeDesktop);
}

export function isCapacitorNative(): boolean {
  return typeof window !== 'undefined' && Boolean(window.Capacitor?.isNativePlatform?.());
}

export function isMobileViewport(): boolean {
  if (typeof window === 'undefined') return false;
  return window.innerWidth < 768 || isCapacitorNative();
}

export function getAndroidEyeGuardPlugin(): CapacitorEyeGuardPlugin | null {
  if (!isCapacitorNative()) return null;
  return window.Capacitor?.Plugins?.EyeGuard ?? null;
}

const FALLBACK_VERSION = '2.2.1';
const GITHUB_RELEASES_URL = 'https://github.com/usotsukisa/Anti-eye/releases';

function compareSemver(a: string, b: string): number {
  const clean = (v: string) =>
    v
      .trim()
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((n) => parseInt(n, 10) || 0);
  const pa = clean(a);
  const pb = clean(b);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const na = pa[i] ?? 0;
    const nb = pb[i] ?? 0;
    if (na > nb) return 1;
    if (na < nb) return -1;
  }
  return 0;
}

export async function getAppVersion(): Promise<string> {
  try {
    if (window.antiEyeDesktop?.getVersion) {
      return (await window.antiEyeDesktop.getVersion()) || FALLBACK_VERSION;
    }
    const androidPlugin = getAndroidEyeGuardPlugin();
    if (androidPlugin?.getAppVersion) {
      const res = await Promise.resolve(androidPlugin.getAppVersion());
      return res?.versionName || FALLBACK_VERSION;
    }
  } catch {
    // ignore
  }
  return FALLBACK_VERSION;
}

export async function checkAppUpdate(): Promise<AppUpdateInfo> {
  if (window.antiEyeDesktop?.checkUpdate) {
    return window.antiEyeDesktop.checkUpdate();
  }
  const androidPlugin = getAndroidEyeGuardPlugin();
  if (androidPlugin?.checkForUpdate) {
    return Promise.resolve(androidPlugin.checkForUpdate());
  }
  // 浏览器预览回退：直接读取公开 GitHub Releases API
  const currentVersion = FALLBACK_VERSION;
  try {
    const res = await fetch('https://api.github.com/repos/usotsukisa/Anti-eye/releases/latest', {
      headers: { Accept: 'application/vnd.github+json' },
    });
    if (res.status === 404) {
      return {
        currentVersion,
        latestVersion: currentVersion,
        hasUpdate: false,
        releaseNotes: '',
        downloadUrl: null,
        assetName: null,
        assetSize: 0,
        htmlUrl: GITHUB_RELEASES_URL,
        publishedAt: null,
      };
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const latestVersion = String(data.tag_name || currentVersion).replace(/^v/i, '');
    const assets: Array<{ name: string; browser_download_url: string; size: number }> =
      Array.isArray(data.assets) ? data.assets : [];
    const pick = assets[0] ?? null;
    return {
      currentVersion,
      latestVersion,
      hasUpdate: compareSemver(latestVersion, currentVersion) > 0 && Boolean(pick),
      releaseNotes: String(data.body || '').trim(),
      downloadUrl: pick?.browser_download_url ?? null,
      assetName: pick?.name ?? null,
      assetSize: pick?.size ?? 0,
      htmlUrl: String(data.html_url || GITHUB_RELEASES_URL),
      publishedAt: data.published_at ?? null,
    };
  } catch (err) {
    return {
      currentVersion,
      latestVersion: currentVersion,
      hasUpdate: false,
      releaseNotes: '',
      downloadUrl: null,
      assetName: null,
      assetSize: 0,
      htmlUrl: GITHUB_RELEASES_URL,
      publishedAt: null,
      error: err instanceof Error ? err.message : '检查更新失败，请稍后重试',
    };
  }
}

export async function downloadAndInstallAppUpdate(
  downloadUrl: string,
  assetName: string,
): Promise<{ ok: boolean; needsInstallPermission?: boolean; error?: string }> {
  if (window.antiEyeDesktop?.installUpdate) {
    return window.antiEyeDesktop.installUpdate(downloadUrl, assetName);
  }
  const androidPlugin = getAndroidEyeGuardPlugin();
  if (androidPlugin?.downloadAndInstallUpdate) {
    return Promise.resolve(androidPlugin.downloadAndInstallUpdate({ downloadUrl, assetName }));
  }
  openExternalUrl(downloadUrl);
  return { ok: true };
}

export function subscribeUpdateProgress(cb: (ev: AppUpdateProgress) => void): () => void {
  if (window.antiEyeDesktop?.onUpdateProgress) {
    return window.antiEyeDesktop.onUpdateProgress(cb);
  }
  const androidPlugin = getAndroidEyeGuardPlugin();
  if (androidPlugin?.addListener) {
    let removed = false;
    let handle: { remove: () => void } | null = null;
    try {
      Promise.resolve(
        androidPlugin.addListener('updateProgress', (ev: AppUpdateProgress) => {
          if (ev) cb(ev);
        }),
      )
        .then((h) => {
          if (removed) h?.remove?.();
          else handle = h ?? null;
        })
        .catch(() => {});
    } catch {
      // ignore
    }
    return () => {
      removed = true;
      try {
        handle?.remove?.();
      } catch {
        // ignore
      }
    };
  }
  return () => {};
}

export function openExternalUrl(url: string): void {
  if (!/^https:\/\//i.test(url)) return;
  if (window.antiEyeDesktop?.openExternal) {
    window.antiEyeDesktop.openExternal(url).catch(() => {});
    return;
  }
  const androidPlugin = getAndroidEyeGuardPlugin();
  if (androidPlugin?.openExternalUrl) {
    Promise.resolve(androidPlugin.openExternalUrl({ url })).catch(() => {});
    return;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

export interface AppSnapshot {
  state: EyeState;
  settings: UserSettings;
  desktop: {
    autoLaunch: boolean;
    trayLowMemoryMode: boolean;
    manualGameMode: boolean;
  };
  lanSync: LanSyncStatus;
}

const WEB_SETTINGS_STORAGE = 'anti_eye_v2_web_settings';

function loadWebSettings(): UserSettings {
  try {
    const raw = localStorage.getItem(WEB_SETTINGS_STORAGE);
    if (!raw) return { ...DEFAULT_SETTINGS };
    return { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<UserSettings>) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

/**
 * 统一跨端控制器（Anti-Eye v2.0 纯净版）：
 * - Windows Electron：直连主进程引擎 IPC（零 HTTP / 零 WebSocket）；
 * - Android Capacitor：直连原生 EyeGuardService 引擎（息屏/切后台永不归零）；
 * - 浏览器预览模式：纯本地 @anti-eye/shared 内存状态机。
 */
export class AntiEyeController {
  private listeners = new Set<(snap: AppSnapshot) => void>();
  private soundListeners = new Set<(kind: 'break_due' | 'rest_complete') => void>();
  private cleanups: Array<() => void> = [];
  private snapshot: AppSnapshot;

  constructor() {
    const settings = loadWebSettings();
    const initial = createInitialState(Date.now());
    const activeInit =
      isElectronDesktop() || isCapacitorNative()
        ? initial
        : onLocalActive(initial, settings, Date.now()).state;
    this.snapshot = {
      state: activeInit,
      settings,
      desktop: { autoLaunch: false, trayLowMemoryMode: true, manualGameMode: false },
      lanSync: { localIps: [], peerIp: null, manualPeerIp: '' },
    };
  }

  getSnapshot(): AppSnapshot {
    return this.snapshot;
  }

  subscribe(cb: (snap: AppSnapshot) => void): () => void {
    this.listeners.add(cb);
    cb(this.snapshot);
    return () => this.listeners.delete(cb);
  }

  onSoundCue(cb: (kind: 'break_due' | 'rest_complete') => void): () => void {
    this.soundListeners.add(cb);
    return () => this.soundListeners.delete(cb);
  }

  private emit(): void {
    for (const cb of this.listeners) cb(this.snapshot);
  }

  private emitSound(kind: 'break_due' | 'rest_complete'): void {
    for (const cb of this.soundListeners) cb(kind);
  }

  async start(): Promise<void> {
    if (isElectronDesktop() && window.antiEyeDesktop) {
      const api = window.antiEyeDesktop;
      const snap = await api.getSnapshot();
      this.snapshot = {
        ...snap,
        lanSync: snap.lanSync ?? this.snapshot.lanSync,
      };
      this.emit();

      this.cleanups.push(
        api.onStateUpdate((next) => {
          this.snapshot = {
            ...next,
            lanSync: next.lanSync ?? this.snapshot.lanSync,
          };
          this.emit();
        }),
      );
      this.cleanups.push(
        api.onSoundCue((kind) => {
          this.emitSound(kind === 'rest_complete' ? 'rest_complete' : 'break_due');
        }),
      );
      return;
    }

    const androidPlugin = getAndroidEyeGuardPlugin();
    if (androidPlugin) {
      try {
        const res = await Promise.resolve(androidPlugin.ensureStarted());
        if (res?.state && res?.settings) {
          this.snapshot = {
            ...this.snapshot,
            state: res.state,
            settings: { ...DEFAULT_SETTINGS, ...res.settings },
            lanSync: res.lanSync ?? this.snapshot.lanSync,
          };
          this.emit();
        }
      } catch {
        // ignore
      }

      if (androidPlugin.addListener) {
        try {
          const handle = await Promise.resolve(
            androidPlugin.addListener('stateUpdate', (data) => {
              if (!data?.state) return;
              this.snapshot = {
                ...this.snapshot,
                state: data.state,
                settings: data.settings
                  ? { ...DEFAULT_SETTINGS, ...data.settings }
                  : this.snapshot.settings,
                lanSync: data.lanSync ?? this.snapshot.lanSync,
              };
              this.emit();
            }),
          );
          if (handle && typeof handle.remove === 'function') {
            this.cleanups.push(() => handle.remove());
          }
        } catch {
          // ignore
        }
      }

      // 回到前台时立刻向原生引擎同步一次最新快照
      const onVis = () => {
        if (!document.hidden) {
          Promise.resolve(androidPlugin.getSnapshot())
            .then((res) => {
              if (res?.state) {
                this.snapshot = {
                  ...this.snapshot,
                  state: res.state,
                  settings: res.settings
                    ? { ...DEFAULT_SETTINGS, ...res.settings }
                    : this.snapshot.settings,
                  lanSync: res.lanSync ?? this.snapshot.lanSync,
                };
                this.emit();
              }
            })
            .catch(() => {});
        }
      };
      document.addEventListener('visibilitychange', onVis);
      this.cleanups.push(() => document.removeEventListener('visibilitychange', onVis));
      return;
    }

    // 纯浏览器本地预览回退模式
    const timer = window.setInterval(() => {
      const res = tickEyeState(this.snapshot.state, this.snapshot.settings, true, Date.now());
      if (res.changed) {
        this.snapshot = { ...this.snapshot, state: res.state };
        this.emit();
        if (res.effects.breakDue || res.effects.restStarted) this.emitSound('break_due');
        if (res.effects.restCompleted) this.emitSound('rest_complete');
      }
    }, 1000);
    this.cleanups.push(() => window.clearInterval(timer));
  }

  async performAction(action: BreakActionType, snoozeSec?: number): Promise<void> {
    if (isElectronDesktop() && window.antiEyeDesktop) {
      await window.antiEyeDesktop.performAction(action, snoozeSec);
      return;
    }
    const androidPlugin = getAndroidEyeGuardPlugin();
    if (androidPlugin) {
      await Promise.resolve(androidPlugin.performAction({ action, snoozeSec }));
      return;
    }
    const res = applyBreakAction(
      this.snapshot.state,
      this.snapshot.settings,
      action,
      true,
      Date.now(),
      snoozeSec,
    );
    this.snapshot = { ...this.snapshot, state: res.state };
    this.emit();
  }

  async updateSettings(patch: Partial<UserSettings>): Promise<void> {
    if (isElectronDesktop() && window.antiEyeDesktop) {
      const res = await window.antiEyeDesktop.updateSettings(patch);
      if (res?.settings) {
        this.snapshot = {
          ...this.snapshot,
          state: res.state ?? this.snapshot.state,
          settings: res.settings,
        };
        this.emit();
      }
      return;
    }
    const androidPlugin = getAndroidEyeGuardPlugin();
    if (androidPlugin) {
      await Promise.resolve(androidPlugin.updateSettings({ patch }));
      return;
    }
    const updated = { ...this.snapshot.settings, ...patch, updatedAtMs: Date.now() };
    try {
      localStorage.setItem(WEB_SETTINGS_STORAGE, JSON.stringify(updated));
    } catch {
      // ignore
    }
    this.snapshot = { ...this.snapshot, settings: updated };
    this.emit();
  }

  async setManualGameMode(enabled: boolean): Promise<void> {
    if (!window.antiEyeDesktop) return;
    await window.antiEyeDesktop.setManualGameMode(enabled);
  }

  async setAutoLaunch(enabled: boolean): Promise<void> {
    if (!window.antiEyeDesktop) return;
    const actual = await window.antiEyeDesktop.setAutoLaunch(enabled);
    this.snapshot = { ...this.snapshot, desktop: { ...this.snapshot.desktop, autoLaunch: actual } };
    this.emit();
  }

  async setTrayLowMemoryMode(enabled: boolean): Promise<void> {
    if (!window.antiEyeDesktop) return;
    const actual = await window.antiEyeDesktop.setTrayLowMemoryMode(enabled);
    this.snapshot = { ...this.snapshot, desktop: { ...this.snapshot.desktop, trayLowMemoryMode: actual } };
    this.emit();
  }

  async setManualPeerIp(ip: string): Promise<void> {
    const clean = ip.trim();
    if (window.antiEyeDesktop?.setManualPeerIp) {
      await window.antiEyeDesktop.setManualPeerIp(clean);
      return;
    }
    const androidPlugin = getAndroidEyeGuardPlugin();
    if (androidPlugin?.setManualPeerIp) {
      await Promise.resolve(androidPlugin.setManualPeerIp({ ip: clean }));
    }
  }

  async pingLanSync(): Promise<void> {
    if (window.antiEyeDesktop?.pingLanSync) {
      await window.antiEyeDesktop.pingLanSync();
      return;
    }
    const androidPlugin = getAndroidEyeGuardPlugin();
    if (androidPlugin?.pingLanSync) {
      await Promise.resolve(androidPlugin.pingLanSync());
    }
  }

  destroy(): void {
    for (const fn of this.cleanups) {
      try {
        fn();
      } catch {
        // ignore
      }
    }
    this.cleanups = [];
  }
}
