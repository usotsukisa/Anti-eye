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

export interface DesktopSnapshot {
  state: EyeState;
  settings: UserSettings;
  desktop: {
    autoLaunch: boolean;
    trayLowMemoryMode: boolean;
    manualGameMode: boolean;
  };
}

export interface AndroidGuardHealth {
  notificationsGranted: boolean;
  ignoringBatteryOptimizations: boolean;
  overlayGranted: boolean;
  manufacturer: string;
}

export type DesktopSoundKind = 'pre_break' | 'rest_start' | 'rest_complete' | 'break_due';

export interface AntiEyeDesktopApi {
  getSnapshot: () => Promise<DesktopSnapshot>;
  performAction: (action: BreakActionType, snoozeSec?: number) => Promise<{ state: EyeState; settings: UserSettings }>;
  updateSettings: (patch: Partial<UserSettings>) => Promise<{ state: EyeState; settings: UserSettings }>;
  setManualGameMode: (enabled: boolean) => Promise<boolean>;
  setAutoLaunch: (enabled: boolean) => Promise<boolean>;
  setTrayLowMemoryMode: (enabled: boolean) => Promise<boolean>;
  testSound: () => Promise<boolean>;
  onStateUpdate: (cb: (snap: DesktopSnapshot) => void) => () => void;
  onSoundCue: (cb: (kind: DesktopSoundKind) => void) => () => void;
}

interface CapacitorEyeGuardPlugin {
  ensureStarted: () => Promise<{ state: EyeState; settings: UserSettings }>;
  getSnapshot: () => Promise<{ state: EyeState; settings: UserSettings }>;
  performAction: (args: { action: BreakActionType; snoozeSec?: number }) => Promise<void>;
  updateSettings: (args: { patch: Partial<UserSettings> }) => Promise<void>;
  getGuardHealth: () => Promise<AndroidGuardHealth>;
  openBatterySettings: () => Promise<void>;
  openNotificationSettings: () => Promise<void>;
  openOverlaySettings: () => Promise<void>;
  testSound: () => Promise<void>;
  previewBubble: () => Promise<{ shown: boolean }>;
  addListener?: (
    event: 'stateUpdate',
    cb: (data: { state: EyeState; settings: UserSettings }) => void,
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

export interface AppSnapshot {
  state: EyeState;
  settings: UserSettings;
  desktop: {
    autoLaunch: boolean;
    trayLowMemoryMode: boolean;
    manualGameMode: boolean;
  };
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
      this.snapshot = snap;
      this.emit();

      this.cleanups.push(
        api.onStateUpdate((next) => {
          this.snapshot = next;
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
