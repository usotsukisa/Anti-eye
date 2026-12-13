import WebSocket from 'ws';

export interface DesktopSyncIdentity {
  deviceId: string;
  deviceName: string;
  serverUrl: string;
  syncKey: string;
}

export interface HeadlessTrayCallbacks {
  onTrayUpdate: (payload: {
    phase: string;
    label: string;
    remainingText: string;
    inGame: boolean;
  }) => void;
  onBreakTrigger: (payload: {
    phase: string;
    breakType: string;
    durationSec: number;
    reminderMode: string;
    afterGame: boolean;
    serverUrl: string;
    syncKey: string;
  }) => void;
  onHideOverlay: () => void;
  onSettingsSynced?: (settings: {
    idleDetectSec?: number;
    gameModeAutoDetect?: boolean;
    gameResumeDelaySec?: number;
    gameProcesses?: string[];
  }) => void;
}

interface StateLike {
  phase: string;
  accumulatedActiveMs: number;
  activeSegmentStartMs: number | null;
  nextBreakAtMs: number | null;
  restEndsAtMs: number | null;
  snoozeUntilMs: number | null;
  currentBreakType: string;
  primaryDeviceId: string | null;
  activeDeviceIds: string[];
  inGame: boolean;
  breakDeferredByGame: boolean;
  version: number;
}

interface SettingsLike {
  workDurationSec: number;
  shortBreakSec: number;
  longBreakSec: number;
  reminderMode: string;
  idleDetectSec: number;
  gameModeAutoDetect: boolean;
  gameResumeDelaySec: number;
  gameProcesses: string[];
}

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
      return '全设备空闲';
  }
}

/**
 * 托盘极简模式主进程轻量守护客户端（纯 Node.js ws，零 Chromium 渲染开销）：
 * 当主窗口关闭释放渲染进程后接管 Windows 端在线心跳、状态同步、托盘倒计时更新与到点弹窗触发。
 */
export class DesktopTrayDaemon {
  private ws: WebSocket | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private trayTickTimer: NodeJS.Timeout | null = null;
  private running = false;

  private isDesktopActive = true;
  private currentInGame = false;
  private currentGameName: string | null = null;
  private lastState: StateLike | null = null;
  private lastSettings: SettingsLike = {
    workDurationSec: 1200,
    shortBreakSec: 20,
    longBreakSec: 300,
    reminderMode: 'gentle',
    idleDetectSec: 45,
    gameModeAutoDetect: true,
    gameResumeDelaySec: 3,
    gameProcesses: [],
  };

  constructor(
    private identity: DesktopSyncIdentity,
    private callbacks: HeadlessTrayCallbacks,
  ) {}

  start(initialActive: boolean, initialInGame: boolean, initialGameName: string | null): void {
    if (this.running) return;
    this.running = true;
    this.isDesktopActive = initialActive;
    this.currentInGame = initialInGame;
    this.currentGameName = initialGameName;

    this.connect();
    this.heartbeatTimer = setInterval(() => {
      if (this.running && this.isDesktopActive) {
        this.sendActive();
      }
    }, 30_000);

    this.trayTickTimer = setInterval(() => this.emitTrayTick(), 1000);
  }

  stop(): void {
    this.running = false;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.trayTickTimer) {
      clearInterval(this.trayTickTimer);
      this.trayTickTimer = null;
    }
    if (this.ws) {
      this.ws.removeAllListeners();
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
  }

  updateIdentity(next: DesktopSyncIdentity): void {
    const changed =
      next.serverUrl !== this.identity.serverUrl || next.syncKey !== this.identity.syncKey;
    this.identity = { ...next };
    if (this.running && changed) {
      this.ws?.close();
    }
  }

  reportActivity(isActive: boolean, lastInputAtMs: number): void {
    this.isDesktopActive = isActive;
    if (!this.running) return;
    if (isActive) {
      this.sendActive();
    } else {
      this.sendJson({
        type: 'device.idle',
        eventId: `win_idle_${Date.now()}`,
        deviceId: this.identity.deviceId,
        lastInputAtMs,
        clientTsMs: Date.now(),
      });
    }
  }

  reportGameState(inGame: boolean, gameName: string | null): void {
    this.currentInGame = inGame;
    this.currentGameName = gameName;
    if (!this.running) return;
    this.sendJson({
      type: 'device.game_state',
      deviceId: this.identity.deviceId,
      inGame,
      gameName,
      clientTsMs: Date.now(),
    });
  }

  sendBreakAction(action: string, snoozeSec?: number): void {
    if (!this.running) return;
    this.sendJson({
      type: 'break.action',
      eventId: `win_act_${Date.now()}`,
      deviceId: this.identity.deviceId,
      action,
      ...(snoozeSec !== undefined ? { snoozeSec } : {}),
      clientTsMs: Date.now(),
    });
  }

  private connect(): void {
    if (!this.running) return;
    const base = this.identity.serverUrl.replace(/^http/i, 'ws').replace(/\/+$/, '');
    const url = `${base}/ws?syncKey=${encodeURIComponent(this.identity.syncKey)}`;

    try {
      const ws = new WebSocket(url);
      this.ws = ws;

      ws.on('open', () => {
        this.sendJson({
          type: 'hello',
          deviceId: this.identity.deviceId,
          deviceName: this.identity.deviceName,
          platform: 'windows',
          isActive: this.isDesktopActive,
          clientTsMs: Date.now(),
        });
        if (this.currentInGame) {
          this.reportGameState(true, this.currentGameName);
        }
      });

      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(raw.toString()) as {
            type: string;
            state?: StateLike;
            settings?: SettingsLike;
            targetDeviceId?: string | null;
            breakType?: string;
            durationSec?: number;
            reminderMode?: string;
            afterGame?: boolean;
          };
          this.handleMessage(msg);
        } catch {
          // ignore
        }
      });

      ws.on('error', () => {
        // handled on close
      });

      ws.on('close', () => {
        if (!this.running) return;
        this.reconnectTimer = setTimeout(() => this.connect(), 3000);
      });
    } catch {
      this.reconnectTimer = setTimeout(() => this.connect(), 4000);
    }
  }

  private handleMessage(msg: {
    type: string;
    state?: StateLike;
    settings?: SettingsLike;
    targetDeviceId?: string | null;
    breakType?: string;
    durationSec?: number;
    reminderMode?: string;
    afterGame?: boolean;
  }): void {
    if (msg.settings) {
      this.lastSettings = { ...this.lastSettings, ...msg.settings };
      this.callbacks.onSettingsSynced?.(msg.settings);
    }

    if (msg.state) {
      this.lastState = msg.state;
      const s = msg.state;
      if (s.inGame || s.breakDeferredByGame || (s.phase !== 'BREAK_DUE' && s.phase !== 'RESTING')) {
        this.callbacks.onHideOverlay();
      }
      this.emitTrayTick();
    }

    if (msg.type === 'break.trigger' && msg.state) {
      const s = msg.state;
      if (s.inGame || s.breakDeferredByGame || this.currentInGame) return;
      const shouldAlertHere =
        !msg.targetDeviceId ||
        msg.targetDeviceId === this.identity.deviceId ||
        (Array.isArray(s.activeDeviceIds) && s.activeDeviceIds.includes(this.identity.deviceId));
      if (shouldAlertHere) {
        this.callbacks.onBreakTrigger({
          phase: s.phase,
          breakType: msg.breakType || s.currentBreakType || 'short',
          durationSec: msg.durationSec || this.lastSettings.shortBreakSec,
          reminderMode: msg.reminderMode || this.lastSettings.reminderMode,
          afterGame: Boolean(msg.afterGame),
          serverUrl: this.identity.serverUrl,
          syncKey: this.identity.syncKey,
        });
      }
    }
  }

  private emitTrayTick(): void {
    const s = this.lastState;
    if (!s) return;
    const now = Date.now();
    let remainingMs = 0;
    if (s.phase === 'RESTING' && s.restEndsAtMs) {
      remainingMs = Math.max(0, s.restEndsAtMs - now);
    } else if (s.phase === 'SNOOZED' && s.snoozeUntilMs) {
      remainingMs = Math.max(0, s.snoozeUntilMs - now);
    } else if (s.phase === 'ACTIVE' && s.nextBreakAtMs) {
      remainingMs = Math.max(0, s.nextBreakAtMs - now);
    } else if (s.phase !== 'BREAK_DUE') {
      remainingMs = Math.max(0, this.lastSettings.workDurationSec * 1000 - s.accumulatedActiveMs);
    }

    this.callbacks.onTrayUpdate({
      phase: s.phase,
      label: phaseLabel(s.phase),
      remainingText: formatMmSs(remainingMs),
      inGame: Boolean(s.inGame || this.currentInGame),
    });
  }

  private sendActive(): void {
    this.sendJson({
      type: 'device.active',
      eventId: `win_act_${Date.now()}`,
      deviceId: this.identity.deviceId,
      deviceName: this.identity.deviceName,
      platform: 'windows',
      clientTsMs: Date.now(),
    });
  }

  private sendJson(obj: Record<string, unknown>): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(obj));
    }
  }
}
