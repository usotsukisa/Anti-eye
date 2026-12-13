import fs from 'node:fs';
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
import { GameStateEvent, WindowsGameDetector } from './gameDetector';
import { createTrayIcon } from './trayIcon';

interface ServerHandleLike {
  port: number;
  lanUrls: string[];
  close: () => Promise<void>;
}

const DEFAULT_PORT = Number(process.env.ANTI_EYE_PORT || 3847);

let mainWindow: BrowserWindow | null = null;
let overlayWindows: BrowserWindow[] = [];
let tray: Tray | null = null;
let embeddedServer: ServerHandleLike | null = null;
let serverUrl = `http://127.0.0.1:${DEFAULT_PORT}`;
let lanUrls: string[] = [];
let isQuitting = false;

let idleThresholdSec = 45;
let isDesktopActive = true;
let isScreenLocked = false;
let idlePollTimer: NodeJS.Timeout | null = null;
let currentTrayPhase = 'ACTIVE';
let gameDetector: WindowsGameDetector | null = null;
let isCurrentlyInGame = false;
let rebuildTrayMenuFn: ((statusLine?: string) => void) | null = null;

// 使用原生动态 import() 加载 ESM 同步服务包，避开 TS CommonJS 改写
const dynamicImport = new Function('specifier', 'return import(specifier)') as <T>(
  specifier: string,
) => Promise<T>;

function resolveWebDistDir(): string | undefined {
  const candidates = [
    path.join(app.getAppPath(), 'web-dist'),
    path.resolve(__dirname, '..', '..', 'web', 'dist'),
    path.resolve(process.cwd(), 'apps', 'web', 'dist'),
  ];
  return candidates.find((p) => fs.existsSync(path.join(p, 'index.html')));
}

async function bootEmbeddedServer(): Promise<void> {
  const webDistDir = resolveWebDistDir();
  const dbPath = path.join(app.getPath('userData'), 'anti-eye.sqlite');

  try {
    const srvMod = await dynamicImport<{
      startAntiEyeServer: (opts: {
        port: number;
        host: string;
        dbPath: string;
        webDistDir?: string;
      }) => Promise<ServerHandleLike>;
    }>('@anti-eye/server');

    embeddedServer = await srvMod.startAntiEyeServer({
      port: DEFAULT_PORT,
      host: '0.0.0.0',
      dbPath,
      webDistDir,
    });
    serverUrl = `http://127.0.0.1:${embeddedServer.port}`;
    lanUrls = embeddedServer.lanUrls;
    console.log(`[Anti-Eye Desktop] 内置同步服务已启动: ${serverUrl}`, lanUrls);
  } catch (err: unknown) {
    // 若 3847 端口已被独立后端占用，则直接复用已有服务
    const code = (err as { code?: string })?.code;
    if (code === 'EADDRINUSE') {
      console.log(`[Anti-Eye Desktop] 检测到已有同步服务运行在 ${serverUrl}，将直接连接。`);
    } else {
      console.error('[Anti-Eye Desktop] 内置同步服务启动失败:', err);
    }
  }
}

function sendActivityToMain(isActive: boolean, lastInputAtMs: number, reason: string): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('anti-eye:activity-change', {
      isActive,
      lastInputAtMs,
      reason,
    });
  }
}

function startWindowsActivityMonitor(): void {
  if (idlePollTimer) clearInterval(idlePollTimer);

  idlePollTimer = setInterval(() => {
    if (isScreenLocked) return;
    const idleSec = powerMonitor.getSystemIdleTime();
    if (isDesktopActive && idleSec >= idleThresholdSec) {
      isDesktopActive = false;
      const lastInputAtMs = Date.now() - idleSec * 1000;
      sendActivityToMain(false, lastInputAtMs, 'idle_timeout');
    } else if (!isDesktopActive && idleSec < Math.min(5, idleThresholdSec)) {
      isDesktopActive = true;
      sendActivityToMain(true, Date.now(), 'input_resumed');
    }
  }, 1000);

  powerMonitor.on('lock-screen', () => {
    isScreenLocked = true;
    if (isDesktopActive) {
      isDesktopActive = false;
      sendActivityToMain(false, Date.now(), 'lock_screen');
    }
  });

  powerMonitor.on('unlock-screen', () => {
    isScreenLocked = false;
    isDesktopActive = true;
    sendActivityToMain(true, Date.now(), 'unlock_screen');
  });

  powerMonitor.on('suspend', () => {
    isScreenLocked = true;
    if (isDesktopActive) {
      isDesktopActive = false;
      sendActivityToMain(false, Date.now(), 'suspend');
    }
  });

  powerMonitor.on('resume', () => {
    isScreenLocked = false;
    isDesktopActive = true;
    sendActivityToMain(true, Date.now(), 'resume');
  });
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

function createMainWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1040,
    height: 740,
    minWidth: 420,
    minHeight: 620,
    title: 'Anti-Eye · 跨端护眼助手',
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
  mainWindow.loadURL(devUrl || serverUrl);

  mainWindow.webContents.on('did-finish-load', () => {
    sendActivityToMain(isDesktopActive, Date.now(), 'window_ready');
    if (gameDetector) {
      mainWindow?.webContents.send('anti-eye:game-state-change', gameDetector.getCurrentState());
    }
  });

  mainWindow.on('close', (e) => {
    if (!isQuitting) {
      e.preventDefault();
      mainWindow?.hide();
    }
  });
}

function createTray(): void {
  tray = new Tray(createTrayIcon('ACTIVE'));
  tray.setToolTip('Anti-Eye · 跨端护眼助手');

  const rebuildMenu = (statusLine = '护眼守护运行中') => {
    const menu = Menu.buildFromTemplate([
      { label: statusLine, enabled: false },
      { type: 'separator' },
      {
        label: '打开 Anti-Eye 主界面',
        click: () => {
          mainWindow?.show();
          mainWindow?.focus();
        },
      },
      {
        label: '立即远眺休息',
        click: () => mainWindow?.webContents.send('anti-eye:tray-action', { action: 'start_rest' }),
      },
      {
        label: '推迟 5 分钟',
        click: () =>
          mainWindow?.webContents.send('anti-eye:tray-action', { action: 'snooze', snoozeSec: 300 }),
      },
      {
        label: '暂停 / 恢复计时',
        click: () =>
          mainWindow?.webContents.send('anti-eye:tray-action', {
            action: currentTrayPhase === 'PAUSED' ? 'resume' : 'pause',
          }),
      },
      {
        label: gameDetector?.isManualOverride()
          ? '🎮 关闭手动游戏防打扰（立即检查局后提醒）'
          : '🎮 开启游戏防打扰（本局结束后提醒）',
        click: () => {
          if (!gameDetector) return;
          gameDetector.setManualOverride(!gameDetector.isManualOverride());
          rebuildMenu();
        },
      },
      { type: 'separator' },
      {
        label: '退出 Anti-Eye',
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

  tray.on('click', () => {
    if (!mainWindow) return;
    if (mainWindow.isVisible()) {
      mainWindow.focus();
    } else {
      mainWindow.show();
    }
  });

  ipcMain.on(
    'anti-eye:tray-status',
    (_e, payload: { phase: string; label: string; remainingText: string; inGame?: boolean }) => {
      if (!tray) return;
      const iconPhase = payload.inGame ? 'IN_GAME' : payload.phase;
      tray.setToolTip(
        payload.inGame
          ? `Anti-Eye · 🎮 游戏防打扰中（局后提醒）`
          : `Anti-Eye · ${payload.label} · ${payload.remainingText}`,
      );
      if (iconPhase !== currentTrayPhase) {
        currentTrayPhase = iconPhase;
        tray.setImage(createTrayIcon(iconPhase));
        rebuildMenu(
          payload.inGame ? '🎮 游戏防打扰中（本局结束后提醒）' : `${payload.label} (${payload.remainingText})`,
        );
      }
    },
  );
}

function showWindowsBreakNotification(title: string, body: string): void {
  if (isCurrentlyInGame) return; // 游戏期间绝不弹出系统通知打扰
  if (Notification.isSupported()) {
    const notif = new Notification({
      title,
      body,
      icon: loadAppIcon(),
      urgency: 'critical',
      silent: false,
    });
    notif.on('click', () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.show();
        mainWindow.focus();
      }
    });
    notif.show();
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.flashFrame(true);
  }
}

function showMultiMonitorOverlays(payload?: {
  phase?: string;
  breakType?: string;
  reminderMode?: string;
  afterGame?: boolean;
  serverUrl?: string;
  syncKey?: string;
}): void {
  if (isCurrentlyInGame) return; // 双重保险：游戏对局中绝不弹遮罩抢焦点
  const reminderMode = payload?.reminderMode === 'strict' ? 'strict' : 'gentle';
  const baseUrl = process.env.ANTI_EYE_DEV_URL || serverUrl;
  const url = new URL(`${baseUrl.replace(/\/+$/, '')}/`);
  url.searchParams.set('mode', 'overlay');
  if (payload?.phase) url.searchParams.set('phase', payload.phase);
  if (payload?.breakType) url.searchParams.set('breakType', payload.breakType);
  if (payload?.reminderMode) url.searchParams.set('reminderMode', payload.reminderMode);
  if (payload?.afterGame) url.searchParams.set('afterGame', '1');
  if (payload?.serverUrl) url.searchParams.set('server', payload.serverUrl);
  if (payload?.syncKey) url.searchParams.set('syncKey', payload.syncKey);
  const overlayUrl = url.toString();

  if (overlayWindows.length > 0) {
    overlayWindows.forEach((w) => {
      if (!w.isDestroyed()) {
        w.show();
        w.setAlwaysOnTop(true, 'screen-saver');
        w.moveTop();
        w.focus();
      }
    });
    return;
  }

  const displays = reminderMode === 'strict' ? screen.getAllDisplays() : [screen.getPrimaryDisplay()];

  for (const display of displays) {
    const isStrict = reminderMode === 'strict';
    const cardW = Math.min(560, display.workArea.width - 40);
    const cardH = Math.min(540, display.workArea.height - 40);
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
      title: 'Anti-Eye · 该休息啦！',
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
      }
    });
    win.loadURL(overlayUrl);
    overlayWindows.push(win);
  }
}

function hideMultiMonitorOverlays(): void {
  for (const win of overlayWindows) {
    if (!win.isDestroyed()) {
      win.close();
    }
  }
  overlayWindows = [];
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.flashFrame(false);
  }
}

function registerIpcHandlers(): void {
  ipcMain.handle('anti-eye:get-server-info', () => {
    const loginSettings = app.getLoginItemSettings();
    return {
      serverUrl,
      lanUrls,
      port: embeddedServer?.port ?? DEFAULT_PORT,
      autoLaunch: Boolean(loginSettings.openAtLogin),
    };
  });

  ipcMain.handle('anti-eye:set-auto-launch', (_e, enabled: boolean) => {
    app.setLoginItemSettings({ openAtLogin: Boolean(enabled) });
    return Boolean(app.getLoginItemSettings().openAtLogin);
  });

  ipcMain.handle('anti-eye:set-idle-threshold', (_e, idleSec: number) => {
    idleThresholdSec = Math.max(15, Math.min(600, Number(idleSec) || 45));
  });

  ipcMain.handle(
    'anti-eye:set-game-config',
    (_e, cfg: { autoDetect: boolean; resumeDelaySec: number; gameProcesses: string[] }) => {
      gameDetector?.updateConfig({
        autoDetect: Boolean(cfg.autoDetect),
        resumeDelaySec: Number(cfg.resumeDelaySec) || 3,
        gameProcesses: Array.isArray(cfg.gameProcesses) ? cfg.gameProcesses : [],
      });
    },
  );

  ipcMain.handle('anti-eye:set-manual-game', (_e, enabled: boolean) => {
    gameDetector?.setManualOverride(Boolean(enabled));
    rebuildTrayMenuFn?.();
    return Boolean(gameDetector?.isManualOverride());
  });

  ipcMain.on('anti-eye:notify-break', (_e, payload: { title: string; body: string }) => {
    showWindowsBreakNotification(payload.title, payload.body);
  });

  ipcMain.on(
    'anti-eye:show-overlay',
    (
      _e,
      payload: {
        phase?: string;
        breakType?: string;
        reminderMode?: string;
        serverUrl?: string;
        syncKey?: string;
      },
    ) => {
      showMultiMonitorOverlays(payload);
    },
  );

  ipcMain.on('anti-eye:hide-overlay', () => {
    hideMultiMonitorOverlays();
  });

  ipcMain.on('anti-eye:overlay-action', (_e, payload: { action: string; snoozeSec?: number }) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('anti-eye:tray-action', payload);
    }
  });
}

// Windows 10/11 必须设置 AppUserModelId，系统原生通知才不会被静默吞掉
app.setAppUserModelId('com.antieye.desktop');

// 单实例锁，防止重复启动多个托盘实例
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (!mainWindow.isVisible()) mainWindow.show();
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    await bootEmbeddedServer();
    registerIpcHandlers();
    createTray();
    createMainWindow();
    startWindowsActivityMonitor();

    gameDetector = new WindowsGameDetector(
      { autoDetect: true, resumeDelaySec: 3, gameProcesses: [] },
      (ev: GameStateEvent) => {
        isCurrentlyInGame = ev.inGame;
        if (ev.inGame) {
          hideMultiMonitorOverlays();
        }
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('anti-eye:game-state-change', ev);
        }
        rebuildTrayMenuFn?.();
      },
    );
    gameDetector.start();
  });

  app.on('before-quit', async () => {
    isQuitting = true;
    if (idlePollTimer) clearInterval(idlePollTimer);
    gameDetector?.stop();
    hideMultiMonitorOverlays();
    if (embeddedServer) {
      await embeddedServer.close().catch(() => {});
      embeddedServer = null;
    }
  });

  app.on('window-all-closed', () => {
    if (isQuitting) {
      app.quit();
    }
  });
}
