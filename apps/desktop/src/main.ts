import fs from 'node:fs';
import path from 'node:path';
import {
  BrowserWindow,
  Menu,
  Tray,
  app,
  ipcMain,
  powerMonitor,
  screen,
} from 'electron';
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

function createMainWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1040,
    height: 740,
    minWidth: 420,
    minHeight: 620,
    title: 'Anti-Eye · 跨端护眼助手',
    icon: createTrayIcon('ACTIVE'),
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
    (_e, payload: { phase: string; label: string; remainingText: string }) => {
      if (!tray) return;
      tray.setToolTip(`Anti-Eye · ${payload.label} · ${payload.remainingText}`);
      if (payload.phase !== currentTrayPhase) {
        currentTrayPhase = payload.phase;
        tray.setImage(createTrayIcon(payload.phase));
        rebuildMenu(`${payload.label} (${payload.remainingText})`);
      }
    },
  );
}

function showMultiMonitorOverlays(): void {
  if (overlayWindows.length > 0) {
    overlayWindows.forEach((w) => {
      if (!w.isDestroyed()) {
        w.show();
        w.setAlwaysOnTop(true, 'screen-saver');
      }
    });
    return;
  }

  const baseUrl = process.env.ANTI_EYE_DEV_URL || serverUrl;
  const overlayUrl = `${baseUrl.replace(/\/+$/, '')}/?mode=overlay`;
  const displays = screen.getAllDisplays();

  for (const display of displays) {
    const win = new BrowserWindow({
      x: display.bounds.x,
      y: display.bounds.y,
      width: display.bounds.width,
      height: display.bounds.height,
      frame: false,
      transparent: true,
      alwaysOnTop: true,
      skipTaskbar: true,
      resizable: false,
      movable: false,
      fullscreenable: false,
      focusable: true,
      hasShadow: false,
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    win.setAlwaysOnTop(true, 'screen-saver');
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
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

  ipcMain.on('anti-eye:show-overlay', () => {
    showMultiMonitorOverlays();
  });

  ipcMain.on('anti-eye:hide-overlay', () => {
    hideMultiMonitorOverlays();
  });
}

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
  });

  app.on('before-quit', async () => {
    isQuitting = true;
    if (idlePollTimer) clearInterval(idlePollTimer);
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
