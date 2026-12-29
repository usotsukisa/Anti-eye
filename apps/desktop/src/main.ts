import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  BrowserWindow,
  Menu,
  Notification,
  Tray,
  app,
  ipcMain,
  nativeImage,
  powerMonitor,
  screen,
} from 'electron';
import type {
  BreakActionType,
  EyeState,
  UdpRelayPacket,
  UserSettings,
} from '@anti-eye/shared';
import { GameStateEvent, WindowsGameDetector } from './gameDetector';
import { NativeSoundPlayer, type SoundCueKind } from './soundPlayer';
import { createTrayIcon } from './trayIcon';
import { UdpPeerRelay } from './udpRelay';
import {
  checkWindowsUpdate,
  downloadAndInstallWindowsUpdate,
  openReleasePage,
} from './updater';

interface SharedEngineModule {
  DEFAULT_SETTINGS: UserSettings;
  createInitialState: (nowMs?: number) => EyeState;
  computeCountdown: (state: EyeState, settings: UserSettings, nowMs: number) => {
    remainingMs: number;
    totalMs: number;
    elapsedMs: number;
    progress: number;
  };
  computeEffectiveActiveMs: (state: EyeState, nowMs: number) => number;
  onLocalActive: (prev: EyeState, settings: UserSettings, nowMs: number) => {
    state: EyeState;
    changed: boolean;
  };
  onLocalIdle: (prev: EyeState, lastInputAtMs: number, nowMs: number) => {
    state: EyeState;
    changed: boolean;
  };
  onPeerPacket: (
    prev: EyeState,
    settings: UserSettings,
    packet: UdpRelayPacket,
    localActive: boolean,
    nowMs: number,
  ) => {
    state: EyeState;
    effects: {
      preBreakWarning?: boolean;
      breakDue?: boolean;
      restStarted?: boolean;
      restCompleted?: boolean;
      afterGame?: boolean;
    };
    changed: boolean;
  };
  onGameStateChange: (
    prev: EyeState,
    settings: UserSettings,
    inGame: boolean,
    gameName: string | null,
    nowMs: number,
  ) => {
    state: EyeState;
    effects: {
      preBreakWarning?: boolean;
      breakDue?: boolean;
      restStarted?: boolean;
      restCompleted?: boolean;
      afterGame?: boolean;
    };
    changed: boolean;
  };
  applyBreakAction: (
    prev: EyeState,
    settings: UserSettings,
    action: BreakActionType,
    localActive: boolean,
    nowMs: number,
    snoozeSec?: number,
  ) => {
    state: EyeState;
    effects: {
      restStarted?: boolean;
      restCompleted?: boolean;
    };
    changed: boolean;
  };
  tickEyeState: (
    prev: EyeState,
    settings: UserSettings,
    localActive: boolean,
    nowMs: number,
  ) => {
    state: EyeState;
    effects: {
      preBreakWarning?: boolean;
      breakDue?: boolean;
      restStarted?: boolean;
      restCompleted?: boolean;
      afterGame?: boolean;
    };
    changed: boolean;
  };
}

const dynamicImport = new Function('specifier', 'return import(specifier)') as <T>(
  specifier: string,
) => Promise<T>;

let shared!: SharedEngineModule;
let mainWindow: BrowserWindow | null = null;
let overlayWindows: BrowserWindow[] = [];
let tray: Tray | null = null;
let gameDetector: WindowsGameDetector | null = null;
let udpRelay: UdpPeerRelay | null = null;
let soundPlayer: NativeSoundPlayer | null = null;

let isQuitting = false;
let isDesktopActive = true;
let isScreenLocked = false;
let trayLowMemoryMode = true;
let deviceId = '';
let deviceName = os.hostname() || 'Windows 电脑';
let lastPeerIp: string | null = null;
let manualPeerIp: string | null = null;
let lastHandshakePeerId = '';
let lastHandshakeMs = 0;

let eyeState!: EyeState;
let settings!: UserSettings;
let tickTimer: NodeJS.Timeout | null = null;
let beaconTimer: NodeJS.Timeout | null = null;
let currentTrayPhase = 'ACTIVE';
let rebuildTrayMenuFn: ((statusLine?: string) => void) | null = null;

function formatMmSs(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function phaseLabel(phase: string): string {
  switch (phase) {
    case 'ACTIVE':
      return '用眼计时中';
    case 'RESTING':
      return '正在远眺护眼';
    case 'BREAK_DUE':
      return '该休息啦！';
    case 'SNOOZED':
      return '已推迟提醒';
    case 'PAUSED':
      return '已暂停计时';
    default:
      return '空闲中';
  }
}

function getPrefsPath(): string {
  return path.join(app.getPath('userData'), 'anti-eye-v2-prefs.json');
}

function loadPrefs(): void {
  settings = { ...shared.DEFAULT_SETTINGS };
  deviceId = `win_${crypto.randomUUID().slice(0, 10)}`;
  try {
    const p = getPrefsPath();
    if (!fs.existsSync(p)) return;
    const raw = JSON.parse(fs.readFileSync(p, 'utf8')) as {
      deviceId?: string;
      deviceName?: string;
      trayLowMemoryMode?: boolean;
      lastPeerIp?: string | null;
      manualPeerIp?: string | null;
      settings?: Partial<UserSettings>;
    };
    if (raw.deviceId) deviceId = raw.deviceId;
    if (raw.deviceName) deviceName = raw.deviceName;
    if (typeof raw.trayLowMemoryMode === 'boolean') trayLowMemoryMode = raw.trayLowMemoryMode;
    if (typeof raw.lastPeerIp === 'string') lastPeerIp = raw.lastPeerIp;
    if (typeof raw.manualPeerIp === 'string') manualPeerIp = raw.manualPeerIp;
    if (raw.settings) settings = { ...shared.DEFAULT_SETTINGS, ...raw.settings };
  } catch {
    // ignore
  }
}

function savePrefs(): void {
  try {
    fs.writeFileSync(
      getPrefsPath(),
      JSON.stringify(
        { deviceId, deviceName, trayLowMemoryMode, lastPeerIp, manualPeerIp, settings },
        null,
        2,
      ),
    );
  } catch {
    // ignore
  }
}

function resolveWebIndexHtml(): string {
  const candidates = [
    path.join(app.getAppPath(), 'web-dist', 'index.html'),
    path.resolve(__dirname, '..', '..', 'web', 'dist', 'index.html'),
    path.resolve(process.cwd(), 'apps', 'web', 'dist', 'index.html'),
  ];
  return candidates.find((p) => fs.existsSync(p)) || candidates[0];
}

function loadAppIcon() {
  const candidates = [
    path.join(app.getAppPath(), 'build', 'icon.png'),
    path.resolve(__dirname, '..', 'build', 'icon.png'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      const img = nativeImage.createFromPath(p);
      if (!img.isEmpty()) return img;
    }
  }
  return createTrayIcon('ACTIVE');
}

function buildDesktopSnapshot() {
  return {
    state: eyeState,
    settings,
    desktop: {
      autoLaunch: Boolean(app.getLoginItemSettings().openAtLogin),
      trayLowMemoryMode,
      manualGameMode: Boolean(gameDetector?.isManualOverride()),
    },
    lanSync: {
      localIps: udpRelay?.getLocalLanIps() ?? [],
      peerIp: udpRelay?.getActivePeerIp() ?? lastPeerIp,
      manualPeerIp: manualPeerIp ?? '',
    },
  };
}

function pushStateToWindows(): void {
  const payload = buildDesktopSnapshot();
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('anti-eye:state-update', payload);
  }
  for (const w of overlayWindows) {
    if (!w.isDestroyed()) {
      w.webContents.send('anti-eye:state-update', payload);
    }
  }
}

function playSoundCue(kind: SoundCueKind, force = false): void {
  if (!force && !settings.soundEnabled) return;
  if (!force && eyeState?.inGame) return;
  soundPlayer?.play(kind);
}

function broadcastUdp(
  type: UdpRelayPacket['type'],
  extra: Partial<UdpRelayPacket> = {},
): void {
  if (!udpRelay) return;
  const now = Date.now();
  const packet: UdpRelayPacket = {
    v: 2,
    type,
    deviceId,
    deviceName,
    platform: 'windows',
    active: isDesktopActive,
    phase: eyeState.phase,
    elapsedMs: shared.computeEffectiveActiveMs(eyeState, now),
    cycleCount: eyeState.cycleCount,
    breakType: eyeState.currentBreakType,
    phaseChangedAtMs: eyeState.phaseChangedAtMs,
    restRemainingMs:
      eyeState.phase === 'RESTING' && eyeState.restEndsAtMs
        ? Math.max(0, eyeState.restEndsAtMs - now)
        : undefined,
    snoozeRemainingMs:
      eyeState.phase === 'SNOOZED' && eyeState.snoozeUntilMs
        ? Math.max(0, eyeState.snoozeUntilMs - now)
        : undefined,
    inGame: eyeState.inGame,
    gameName: eyeState.gameName,
    ts: now,
    ...extra,
  };
  udpRelay.broadcast(packet);
  // 关键动作/设置更新 350ms 后补发一次，彻底消除 Wi-Fi UDP 偶发丢包
  if (type === 'action' || type === 'settings') {
    setTimeout(() => {
      udpRelay?.broadcast(packet);
    }, 350);
  }
}

function showWindowsNotification(title: string, body: string, critical = false): void {
  if (eyeState.inGame) return;
  if (!Notification.isSupported()) return;
  const notif = new Notification({
    title,
    body,
    icon: loadAppIcon(),
    urgency: critical ? 'critical' : 'normal',
    silent: !settings.soundEnabled,
  });
  notif.on('click', () => openOrFocusMainWindow());
  notif.show();
}

function showBreakOverlays(): void {
  if (eyeState.inGame) return;
  const isStrict = settings.reminderMode === 'strict';
  if (overlayWindows.length > 0) {
    overlayWindows.forEach((w) => {
      if (!w.isDestroyed()) {
        w.show();
        w.setAlwaysOnTop(true, 'screen-saver');
        w.moveTop();
        w.focus();
      }
    });
    pushStateToWindows();
    return;
  }

  const indexHtml = resolveWebIndexHtml();
  const displays = isStrict ? screen.getAllDisplays() : [screen.getPrimaryDisplay()];

  for (const display of displays) {
    const cardW = Math.min(540, display.workArea.width - 40);
    const cardH = Math.min(520, display.workArea.height - 40);
    const cardX = Math.round(display.workArea.x + (display.workArea.width - cardW) / 2);
    const cardY = Math.round(display.workArea.y + (display.workArea.height - cardH) / 2);

    const win = new BrowserWindow({
      x: isStrict ? display.bounds.x : cardX,
      y: isStrict ? display.bounds.y : cardY,
      width: isStrict ? display.bounds.width : cardW,
      height: isStrict ? display.bounds.height : cardH,
      frame: false,
      transparent: false,
      backgroundColor: '#101511',
      opacity: isStrict ? 0.95 : 0.98,
      alwaysOnTop: true,
      skipTaskbar: false,
      resizable: false,
      movable: !isStrict,
      fullscreenable: isStrict,
      focusable: true,
      show: false,
      title: '远眺 · 护眼休息',
      icon: loadAppIcon(),
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    win.setAlwaysOnTop(true, 'screen-saver');
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    win.once('ready-to-show', () => {
      if (!win.isDestroyed()) {
        win.show();
        win.moveTop();
        win.focus();
        win.webContents.send('anti-eye:state-update', buildDesktopSnapshot());
      }
    });
    win.loadFile(indexHtml, { query: { mode: 'overlay' } });
    overlayWindows.push(win);
  }
}

function hideBreakOverlays(): void {
  for (const w of overlayWindows) {
    if (!w.isDestroyed()) w.close();
  }
  overlayWindows = [];
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.flashFrame(false);
  }
}

function handleEngineEffects(effects: {
  preBreakWarning?: boolean;
  breakDue?: boolean;
  restStarted?: boolean;
  restCompleted?: boolean;
  afterGame?: boolean;
}): void {
  const isLong = eyeState.currentBreakType === 'long';
  const durText = isLong
    ? `${Math.round(settings.longBreakSec / 60)} 分钟`
    : `${settings.shortBreakSec} 秒`;

  if (effects.preBreakWarning) {
    playSoundCue('pre_break');
    showWindowsNotification(
      `👁 ${settings.preBreakWarnSec} 秒后开始护眼远眺`,
      settings.autoStartRest
        ? `即将自动进入 ${durText} 远眺倒计时，手头工作可顺手收尾。`
        : `即将提醒你休息 ${durText}，可点击托盘推迟 5 分钟。`,
      false,
    );
  }

  if (effects.restStarted) {
    playSoundCue('rest_start');
    showBreakOverlays();
    if (effects.afterGame) {
      showWindowsNotification(
        '🎮 刚打完一局游戏，顺便护个眼吧！',
        `已自动开始 ${durText} 远眺倒计时，望向窗外放松双眼。`,
        false,
      );
    }
  }

  if (effects.breakDue) {
    playSoundCue('rest_start');
    showBreakOverlays();
    showWindowsNotification(
      effects.afterGame ? '🎮 刚打完一局游戏，该护眼休息啦！' : '👁 20-20-20 护眼时间到！',
      `请点击「开始远眺」，向 6 米外凝望 ${durText} 放松双眼。`,
      true,
    );
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.flashFrame(true);
  }

  if (effects.restCompleted) {
    playSoundCue('rest_complete');
    setTimeout(() => hideBreakOverlays(), 450);
  }

  if (eyeState.phase !== 'RESTING' && eyeState.phase !== 'BREAK_DUE') {
    hideBreakOverlays();
  }
}

function updateTrayVisual(): void {
  if (!tray) return;
  const cd = shared.computeCountdown(eyeState, settings, Date.now());
  const remainText = formatMmSs(cd.remainingMs);
  const label = phaseLabel(eyeState.phase);
  const iconPhase = eyeState.inGame ? 'IN_GAME' : eyeState.phase;
  const memTag = mainWindow ? '' : ' · 极简省内存';

  tray.setToolTip(
    eyeState.inGame
      ? `远眺 · 🎮 游戏防打扰中（局后提醒）${memTag}`
      : `远眺 · ${label} · ${remainText}${memTag}`,
  );

  if (iconPhase !== currentTrayPhase) {
    currentTrayPhase = iconPhase;
    tray.setImage(createTrayIcon(iconPhase));
    rebuildTrayMenuFn?.(
      eyeState.inGame ? '🎮 游戏防打扰中（局后提醒）' : `${label} (${remainText})`,
    );
  }
}

function executeAction(action: BreakActionType, snoozeSec?: number, fromPeer = false): void {
  const res = shared.applyBreakAction(eyeState, settings, action, isDesktopActive, Date.now(), snoozeSec);
  eyeState = res.state;
  handleEngineEffects(res.effects);
  pushStateToWindows();
  updateTrayVisual();
  if (!fromPeer) {
    broadcastUdp('action', { action, snoozeSec });
  }
}

function createMainWindow(): void {
  mainWindow = new BrowserWindow({
    width: 920,
    height: 700,
    minWidth: 420,
    minHeight: 600,
    title: '远眺 · FarLook',
    icon: loadAppIcon(),
    autoHideMenuBar: true,
    backgroundColor: '#F6FBF4',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  const devUrl = process.env.ANTI_EYE_DEV_URL;
  if (devUrl) {
    mainWindow.loadURL(devUrl);
  } else {
    mainWindow.loadFile(resolveWebIndexHtml());
  }

  mainWindow.webContents.on('did-finish-load', () => {
    pushStateToWindows();
  });

  mainWindow.on('close', (e) => {
    if (!isQuitting) {
      if (trayLowMemoryMode) {
        // 托盘极简省内存模式：彻底销毁 Chromium 渲染进程，仅保留超轻量主进程守护
        const win = mainWindow;
        mainWindow = null;
        if (win && !win.isDestroyed()) win.destroy();
        updateTrayVisual();
      } else {
        e.preventDefault();
        mainWindow?.hide();
      }
    }
  });
}

function openOrFocusMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow();
  } else {
    if (!mainWindow.isVisible()) mainWindow.show();
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
}

function createTray(): void {
  tray = new Tray(createTrayIcon('ACTIVE'));
  tray.setToolTip('远眺 · FarLook');

  const rebuildMenu = (statusLine = '护眼守护运行中') => {
    const menu = Menu.buildFromTemplate([
      { label: statusLine, enabled: false },
      { type: 'separator' },
      { label: '打开 远眺 主界面', click: () => openOrFocusMainWindow() },
      { label: '立即远眺休息', click: () => executeAction('start_rest') },
      { label: '推迟 5 分钟', click: () => executeAction('snooze', 300) },
      {
        label: eyeState.phase === 'PAUSED' ? '恢复护眼计时' : '暂停护眼计时',
        click: () => executeAction(eyeState.phase === 'PAUSED' ? 'resume' : 'pause'),
      },
      {
        label: gameDetector?.isManualOverride()
          ? '🎮 关闭手动游戏防打扰（检查局后提醒）'
          : '🎮 开启游戏防打扰（本局结束后提醒）',
        click: () => {
          if (!gameDetector) return;
          gameDetector.setManualOverride(!gameDetector.isManualOverride());
          rebuildMenu();
        },
      },
      { type: 'separator' },
      {
        label: '退出 远眺',
        click: () => {
          isQuitting = true;
          app.quit();
        },
      },
    ]);
    tray?.setContextMenu(menu);
  };

  rebuildTrayMenuFn = rebuildMenu;
  rebuildMenu();
  tray.on('click', () => openOrFocusMainWindow());
}

function startCoreLoops(): void {
  // 1 秒本地状态滴答 + Windows 原生键鼠空闲检测
  tickTimer = setInterval(() => {
    const now = Date.now();
    if (!isScreenLocked) {
      const idleSec = powerMonitor.getSystemIdleTime();
      if (isDesktopActive && idleSec >= settings.idleDetectSec) {
        isDesktopActive = false;
        const lastInputAt = now - idleSec * 1000;
        const idleRes = shared.onLocalIdle(eyeState, lastInputAt, now);
        if (idleRes.changed) {
          eyeState = idleRes.state;
          broadcastUdp('idle');
          pushStateToWindows();
        }
      } else if (!isDesktopActive && idleSec < Math.min(5, settings.idleDetectSec)) {
        isDesktopActive = true;
        const actRes = shared.onLocalActive(eyeState, settings, now);
        if (actRes.changed) {
          eyeState = actRes.state;
          broadcastUdp('beacon');
          pushStateToWindows();
        }
      }
    }

    const tick = shared.tickEyeState(eyeState, settings, isDesktopActive, now);
    if (tick.changed) {
      eyeState = tick.state;
      handleEngineEffects(tick.effects);
      pushStateToWindows();
      if (tick.effects.restStarted) {
        broadcastUdp('action', { action: 'start_rest' });
      }
      if (tick.effects.restCompleted) {
        broadcastUdp('action', { action: 'complete_rest' });
      }
    }
    updateTrayVisual();
  }, 1000);

  // 每 4 秒发一次极轻量局域网 UDP 信标（~130 字节），让电脑与手机始终锁定在同一秒、绝不打架
  beaconTimer = setInterval(() => {
    if (
      isDesktopActive ||
      eyeState.inGame ||
      eyeState.phase === 'RESTING' ||
      eyeState.phase === 'SNOOZED'
    ) {
      broadcastUdp('beacon');
    }
  }, 4_000);

  powerMonitor.on('lock-screen', () => {
    isScreenLocked = true;
    if (isDesktopActive) {
      isDesktopActive = false;
      const res = shared.onLocalIdle(eyeState, Date.now(), Date.now());
      if (res.changed) {
        eyeState = res.state;
        broadcastUdp('idle');
        pushStateToWindows();
      }
    }
  });

  powerMonitor.on('unlock-screen', () => {
    isScreenLocked = false;
    isDesktopActive = true;
    const res = shared.onLocalActive(eyeState, settings, Date.now());
    if (res.changed) {
      eyeState = res.state;
      broadcastUdp('beacon');
      pushStateToWindows();
    }
  });

  powerMonitor.on('suspend', () => {
    isScreenLocked = true;
    if (isDesktopActive) {
      isDesktopActive = false;
      const res = shared.onLocalIdle(eyeState, Date.now(), Date.now());
      if (res.changed) {
        eyeState = res.state;
        broadcastUdp('idle');
      }
    }
  });

  powerMonitor.on('resume', () => {
    isScreenLocked = false;
    isDesktopActive = true;
    const res = shared.onLocalActive(eyeState, settings, Date.now());
    if (res.changed) {
      eyeState = res.state;
      broadcastUdp('beacon');
      pushStateToWindows();
    }
  });
}

function registerIpcHandlers(): void {
  ipcMain.handle('anti-eye:get-snapshot', () => buildDesktopSnapshot());

  ipcMain.handle(
    'anti-eye:action',
    (_e, payload: { action: BreakActionType; snoozeSec?: number }) => {
      executeAction(payload.action, payload.snoozeSec);
      return { state: eyeState, settings };
    },
  );

  ipcMain.handle('anti-eye:update-settings', (_e, patch: Partial<UserSettings>) => {
    const now = Date.now();
    settings = { ...settings, ...patch, updatedAtMs: now };
    settings.workDurationSec = Math.max(60, Math.min(7200, Math.round(settings.workDurationSec)));
    settings.shortBreakSec = Math.max(5, Math.min(600, Math.round(settings.shortBreakSec)));
    settings.longBreakSec = Math.max(30, Math.min(1800, Math.round(settings.longBreakSec)));
    settings.autoResetIdleSec = Math.max(10, Math.min(600, Math.round(settings.autoResetIdleSec)));
    settings.idleDetectSec = Math.max(15, Math.min(600, Math.round(settings.idleDetectSec)));
    settings.preBreakWarnSec = Math.max(0, Math.min(60, Math.round(settings.preBreakWarnSec)));
    savePrefs();

    gameDetector?.updateConfig({
      autoDetect: settings.gameModeAutoDetect,
      resumeDelaySec: settings.gameResumeDelaySec,
      gameProcesses: settings.gameProcesses || [],
    });

    if (eyeState.phase === 'ACTIVE' && eyeState.activeSegmentStartMs !== null) {
      const elapsed = shared.computeEffectiveActiveMs(eyeState, now);
      const remain = Math.max(5000, settings.workDurationSec * 1000 - elapsed);
      eyeState = {
        ...eyeState,
        nextBreakAtMs: now + remain,
        preBreakWarned: remain <= settings.preBreakWarnSec * 1000,
        updatedAtMs: now,
      };
    }

    // 同步核心护眼节奏到同 Wi-Fi 的手机端
    broadcastUdp('settings', {
      settings: {
        workDurationSec: settings.workDurationSec,
        shortBreakSec: settings.shortBreakSec,
        longBreakSec: settings.longBreakSec,
        autoResetIdleSec: settings.autoResetIdleSec,
        autoStartRest: settings.autoStartRest,
        preBreakWarnSec: settings.preBreakWarnSec,
        dndEnabled: settings.dndEnabled,
        dndStart: settings.dndStart,
        dndEnd: settings.dndEnd,
      },
    });
    pushStateToWindows();
    return { state: eyeState, settings };
  });

  ipcMain.handle('anti-eye:set-manual-game', (_e, enabled: boolean) => {
    gameDetector?.setManualOverride(Boolean(enabled));
    rebuildTrayMenuFn?.();
    pushStateToWindows();
    return Boolean(gameDetector?.isManualOverride());
  });

  ipcMain.handle('anti-eye:set-auto-launch', (_e, enabled: boolean) => {
    app.setLoginItemSettings({ openAtLogin: Boolean(enabled) });
    return Boolean(app.getLoginItemSettings().openAtLogin);
  });

  ipcMain.handle('anti-eye:set-tray-low-memory', (_e, enabled: boolean) => {
    trayLowMemoryMode = Boolean(enabled);
    savePrefs();
    return trayLowMemoryMode;
  });

  ipcMain.handle('anti-eye:test-sound', () => {
    playSoundCue('rest_start', true);
    return true;
  });

  ipcMain.handle('anti-eye:get-version', () => app.getVersion());

  ipcMain.handle('anti-eye:check-update', async () => checkWindowsUpdate());

  ipcMain.handle(
    'anti-eye:install-update',
    async (_e, payload: { downloadUrl: string; assetName: string }) => {
      return downloadAndInstallWindowsUpdate(payload.downloadUrl, payload.assetName, (ev) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('anti-eye:update-progress', ev);
        }
      });
    },
  );

  ipcMain.handle('anti-eye:open-external', (_e, url: string) => {
    openReleasePage(url);
    return true;
  });

  ipcMain.handle('anti-eye:set-manual-peer-ip', (_e, ip: string) => {
    const trimmed = (ip || '').trim();
    manualPeerIp = trimmed || null;
    udpRelay?.setManualPeerIp(manualPeerIp);
    savePrefs();
    broadcastUdp('beacon');
    pushStateToWindows();
    return manualPeerIp ?? '';
  });

  ipcMain.handle('anti-eye:ping-lan-sync', () => {
    broadcastUdp('beacon');
    pushStateToWindows();
    return true;
  });
}

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.setAppUserModelId('com.antieye.desktop');

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => openOrFocusMainWindow());

  app.whenReady().then(async () => {
    shared = await dynamicImport<SharedEngineModule>('@anti-eye/shared');
    soundPlayer = new NativeSoundPlayer(path.join(app.getPath('userData'), 'sounds'));
    loadPrefs();
    eyeState = shared.onLocalActive(shared.createInitialState(Date.now()), settings, Date.now()).state;

    udpRelay = new UdpPeerRelay(deviceId, (pkt, senderIp) => {
      const now = Date.now();
      if (senderIp && senderIp !== lastPeerIp) {
        lastPeerIp = senderIp;
        savePrefs();
      }
      if (pkt.type === 'settings' && pkt.settings) {
        const remoteUpdated = Number(pkt.settings.updatedAtMs || 0);
        if (remoteUpdated >= settings.updatedAtMs) {
          settings = { ...settings, ...pkt.settings, updatedAtMs: remoteUpdated || now };
          savePrefs();
          pushStateToWindows();
        }
        return;
      }
      const res = shared.onPeerPacket(eyeState, settings, pkt, isDesktopActive, now);
      if (res.changed) {
        eyeState = res.state;
        handleEngineEffects(res.effects);
        pushStateToWindows();
        updateTrayVisual();
      }
      // 首次握手或超过 60 秒重新发现对端时，立即回发当前状态与节律设置，确保双端秒级对齐
      if (pkt.deviceId !== lastHandshakePeerId || now - lastHandshakeMs > 60_000) {
        lastHandshakePeerId = pkt.deviceId;
        lastHandshakeMs = now;
        broadcastUdp('beacon');
        if (settings.updatedAtMs > 0) {
          broadcastUdp('settings', {
            settings: {
              workDurationSec: settings.workDurationSec,
              shortBreakSec: settings.shortBreakSec,
              longBreakSec: settings.longBreakSec,
              cyclesPerLongBreak: settings.cyclesPerLongBreak,
              autoResetIdleSec: settings.autoResetIdleSec,
              autoStartRest: settings.autoStartRest,
              preBreakWarnSec: settings.preBreakWarnSec,
              dndEnabled: settings.dndEnabled,
              dndStart: settings.dndStart,
              dndEnd: settings.dndEnd,
              updatedAtMs: settings.updatedAtMs,
            },
          });
        }
      }
    });
    udpRelay.setInitialPeers(lastPeerIp, manualPeerIp);
    udpRelay.start();

    registerIpcHandlers();
    createTray();
    createMainWindow();
    startCoreLoops();

    gameDetector = new WindowsGameDetector(
      {
        autoDetect: settings.gameModeAutoDetect,
        resumeDelaySec: settings.gameResumeDelaySec,
        gameProcesses: settings.gameProcesses || [],
      },
      (ev: GameStateEvent) => {
        const res = shared.onGameStateChange(eyeState, settings, ev.inGame, ev.gameName, Date.now());
        if (res.changed) {
          eyeState = res.state;
          if (ev.inGame) hideBreakOverlays();
          handleEngineEffects(res.effects);
          broadcastUdp('beacon');
          pushStateToWindows();
          updateTrayVisual();
        }
        rebuildTrayMenuFn?.();
      },
    );
    gameDetector.start();
  });

  app.on('before-quit', () => {
    isQuitting = true;
    if (tickTimer) clearInterval(tickTimer);
    if (beaconTimer) clearInterval(beaconTimer);
    udpRelay?.stop();
    gameDetector?.stop();
    hideBreakOverlays();
  });

  app.on('window-all-closed', () => {
    if (isQuitting) app.quit();
  });
}
