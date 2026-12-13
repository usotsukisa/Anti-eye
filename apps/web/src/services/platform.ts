import type { EyePhase, PlatformType } from '@anti-eye/shared';

export interface DesktopBridgeApi {
  isElectron: true;
  platform: PlatformType;
  getServerInfo: () => Promise<{
    serverUrl: string;
    lanUrls: string[];
    port: number;
    autoLaunch: boolean;
    trayLowMemoryMode: boolean;
  }>;
  setAutoLaunch: (enabled: boolean) => Promise<boolean>;
  setTrayLowMemoryMode?: (enabled: boolean) => Promise<boolean>;
  syncDesktopConfig?: (cfg: {
    deviceId: string;
    deviceName: string;
    serverUrl: string;
    syncKey: string;
  }) => Promise<void>;
  setIdleThreshold: (idleSec: number) => Promise<void>;
  setGameDetectorConfig?: (cfg: {
    autoDetect: boolean;
    resumeDelaySec: number;
    gameProcesses: string[];
  }) => Promise<void>;
  setManualGameMode?: (enabled: boolean) => Promise<boolean>;
  updateTrayStatus: (payload: {
    phase: EyePhase;
    label: string;
    remainingText: string;
    inGame?: boolean;
  }) => void;
  notifyBreak?: (payload: { title: string; body: string }) => void;
  showBreakOverlay: (payload: {
    phase: EyePhase;
    breakType: 'short' | 'long';
    reminderMode: 'gentle' | 'strict';
    afterGame?: boolean;
    serverUrl?: string;
    syncKey?: string;
  }) => void;
  hideBreakOverlay: () => void;
  sendOverlayAction: (action: string, snoozeSec?: number) => void;
  onActivityChange: (cb: (ev: { isActive: boolean; lastInputAtMs: number; reason: string }) => void) => () => void;
  onTrayAction: (cb: (ev: { action: string; snoozeSec?: number }) => void) => () => void;
  onGameStateChange?: (cb: (ev: { inGame: boolean; gameName: string | null; source: string }) => void) => () => void;
}

export interface AndroidGuardHealth {
  notificationsGranted: boolean;
  ignoringBatteryOptimizations: boolean;
  pendingSegments: number;
  pendingEvents: number;
}

export interface CapacitorEyeGuardPlugin {
  startMonitoring: (opts: {
    serverUrl: string;
    syncKey: string;
    deviceId: string;
    deviceName: string;
  }) => Promise<void>;
  stopMonitoring: () => Promise<void>;
  getGuardHealth?: () => Promise<AndroidGuardHealth>;
  requestCameraPermission?: () => Promise<{ granted: boolean }>;
  scanQrCode?: () => Promise<{ rawValue?: string; cancelled?: boolean; denied?: boolean }>;
  openBatterySettings?: () => Promise<void>;
  openNotificationSettings?: () => Promise<void>;
  notifyBreak: (opts: { title: string; body: string }) => Promise<void>;
  addListener: (
    eventName: 'screenStateChange',
    listenerFunc: (data: { isActive: boolean; timestampMs: number }) => void,
  ) => Promise<{ remove: () => void }>;
}

declare global {
  interface Window {
    antiEyeDesktop?: DesktopBridgeApi;
    Capacitor?: {
      isNativePlatform?: () => boolean;
      getPlatform?: () => string;
      Plugins?: {
        EyeGuard?: CapacitorEyeGuardPlugin;
      };
    };
  }
}

export interface LocalClientConfig {
  deviceId: string;
  deviceName: string;
  platform: PlatformType;
  serverUrl: string;
  syncKey: string;
}

const CONFIG_STORAGE_KEY = 'anti_eye_client_config_v1';

export function detectPlatform(): PlatformType {
  if (typeof window === 'undefined') return 'web';
  if (window.antiEyeDesktop?.isElectron) {
    return window.antiEyeDesktop.platform || 'windows';
  }
  const capPlat = window.Capacitor?.getPlatform?.();
  if (capPlat === 'android') return 'android';
  if (capPlat === 'ios') return 'ios';

  const ua = navigator.userAgent.toLowerCase();
  if (ua.includes('android')) return 'android';
  if (ua.includes('iphone') || ua.includes('ipad')) return 'ios';
  if (ua.includes('windows')) return 'windows';
  if (ua.includes('mac os')) return 'macos';
  if (ua.includes('linux')) return 'linux';
  return 'web';
}

function defaultDeviceName(platform: PlatformType): string {
  switch (platform) {
    case 'windows':
      return 'Windows 电脑';
    case 'android':
      return 'Android 手机';
    case 'macos':
      return 'Mac 电脑';
    case 'ios':
      return 'iPhone';
    case 'linux':
      return 'Linux 电脑';
    default:
      return '浏览器设备';
  }
}

function randomId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function isCapacitorNative(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(window.Capacitor?.isNativePlatform?.());
}

function defaultServerUrl(): string {
  if (typeof window === 'undefined') return 'http://127.0.0.1:3847';
  // 在 Capacitor Android 原生 App 内，window.location.origin 是手机本地的 http://localhost，并非同步服务器
  if (isCapacitorNative()) {
    return '';
  }
  if (window.location.protocol === 'http:' || window.location.protocol === 'https:') {
    // Vite 开发服务器端口 5173 默认转发至 3847
    if (window.location.port === '5173') {
      return `${window.location.protocol}//${window.location.hostname}:3847`;
    }
    return window.location.origin;
  }
  return 'http://127.0.0.1:3847';
}

function sanitizeServerUrl(raw: string): string {
  const cleaned = (raw || '').trim().replace(/\/+$/, '');
  if (!cleaned) return '';
  // 防止 Android 原生 App 误连手机自身的 localhost / 127.0.0.1
  if (isCapacitorNative() && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(cleaned)) {
    return '';
  }
  return cleaned;
}

export function loadClientConfig(): LocalClientConfig {
  const platform = detectPlatform();
  let saved: Partial<LocalClientConfig> = {};
  try {
    const raw = localStorage.getItem(CONFIG_STORAGE_KEY);
    if (raw) saved = JSON.parse(raw) as Partial<LocalClientConfig>;
  } catch {
    // ignore
  }

  // 支持 Android 扫描桌面端配对二维码自动填入 syncKey 与 serverUrl
  const params = new URLSearchParams(window.location.search);
  const urlSyncKey = params.get('syncKey');
  const urlServer = params.get('server');

  const config: LocalClientConfig = {
    deviceId: saved.deviceId || randomId(),
    deviceName: saved.deviceName || defaultDeviceName(platform),
    platform,
    serverUrl: sanitizeServerUrl(urlServer || saved.serverUrl || defaultServerUrl()),
    syncKey: (urlSyncKey || saved.syncKey || 'my-anti-eye-room').trim(),
  };

  saveClientConfig(config);

  // 清理地址栏里的敏感 syncKey 参数
  if (urlSyncKey || urlServer) {
    const cleanUrl = new URL(window.location.href);
    cleanUrl.searchParams.delete('syncKey');
    cleanUrl.searchParams.delete('server');
    window.history.replaceState({}, '', cleanUrl.pathname + cleanUrl.search);
  }

  return config;
}

export function saveClientConfig(config: LocalClientConfig): void {
  try {
    localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // ignore
  }
}

export function requestBrowserNotificationPermission(): void {
  if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
    Notification.requestPermission().catch(() => {});
  }
}

export function showNativeBreakNotification(title: string, body: string): void {
  if (navigator.vibrate) {
    navigator.vibrate([220, 100, 220]);
  }
  if (window.antiEyeDesktop?.notifyBreak) {
    window.antiEyeDesktop.notifyBreak({ title, body });
    return;
  }
  if (window.Capacitor?.Plugins?.EyeGuard) {
    window.Capacitor.Plugins.EyeGuard.notifyBreak({ title, body }).catch(() => {});
    return;
  }
  if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    try {
      new Notification(title, {
        body,
        icon: '/icons/icon.svg',
        tag: 'anti-eye-break',
      });
    } catch {
      // SW notification fallback
      navigator.serviceWorker?.ready
        .then((reg) => reg.showNotification(title, { body, icon: '/icons/icon.svg', tag: 'anti-eye-break' }))
        .catch(() => {});
    }
  }
}

/**
 * 统一跨平台活跃感知器：
 * - Windows Electron：监听系统级键鼠空闲 + 锁屏/休眠
 * - Android Capacitor：监听原生前台服务亮屏/息屏广播
 * - Android/Web PWA：监听页面可见性 + 触摸/交互活跃超时
 */
export function startPlatformActivityWatcher(opts: {
  idleDetectSec: number;
  onActive: () => void;
  onIdle: (lastInputAtMs: number) => void;
}): () => void {
  // 1. Electron Windows 原生监听
  if (window.antiEyeDesktop?.isElectron) {
    window.antiEyeDesktop.setIdleThreshold(opts.idleDetectSec).catch(() => {});
    return window.antiEyeDesktop.onActivityChange((ev) => {
      if (ev.isActive) {
        opts.onActive();
      } else {
        opts.onIdle(ev.lastInputAtMs);
      }
    });
  }

  // 2. Capacitor Android 原生监听 + Web 交互双保险（兼容同步/Promise 返回值，绝不崩溃）
  const cleanups: Array<() => void> = [];
  try {
    const eyeGuard = window.Capacitor?.Plugins?.EyeGuard;
    if (eyeGuard && typeof eyeGuard.addListener === 'function') {
      const maybePromise = eyeGuard.addListener('screenStateChange', (data) => {
        if (data?.isActive) {
          opts.onActive();
        } else {
          opts.onIdle(data?.timestampMs || Date.now());
        }
      });
      Promise.resolve(maybePromise)
        .then((handle) => {
          if (handle && typeof handle.remove === 'function') {
            cleanups.push(() => {
              try {
                handle.remove();
              } catch {
                // ignore
              }
            });
          }
        })
        .catch(() => {});
    }
  } catch {
    // ignore native bridge error
  }

  // 3. Web / Android PWA 监听
  let lastInputAt = Date.now();
  let isCurrentlyActive = document.visibilityState === 'visible';
  if (isCurrentlyActive) {
    opts.onActive();
  }

  const markUserInput = () => {
    lastInputAt = Date.now();
    if (!isCurrentlyActive && document.visibilityState === 'visible') {
      isCurrentlyActive = true;
      opts.onActive();
    }
  };

  const handleVisibility = () => {
    if (document.visibilityState === 'visible') {
      lastInputAt = Date.now();
      isCurrentlyActive = true;
      opts.onActive();
    } else {
      isCurrentlyActive = false;
      opts.onIdle(Date.now());
    }
  };

  const events: Array<keyof WindowEventMap> = ['pointerdown', 'keydown', 'touchstart', 'scroll'];
  events.forEach((name) => window.addEventListener(name, markUserInput, { passive: true }));
  document.addEventListener('visibilitychange', handleVisibility);

  const idleCheckTimer = window.setInterval(() => {
    if (
      isCurrentlyActive &&
      document.visibilityState === 'visible' &&
      Date.now() - lastInputAt >= opts.idleDetectSec * 1000
    ) {
      isCurrentlyActive = false;
      opts.onIdle(lastInputAt);
    }
  }, 5000);

  cleanups.push(() => {
    events.forEach((name) => window.removeEventListener(name, markUserInput));
    document.removeEventListener('visibilitychange', handleVisibility);
    clearInterval(idleCheckTimer);
  });

  return () => {
    cleanups.forEach((fn) => fn());
  };
}
