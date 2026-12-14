import {
  BreakActionType,
  ClientWsMessage,
  DEFAULT_SETTINGS,
  DevicePresence,
  EyeStateSnapshot,
  OfflineEventItem,
  ServerWsMessage,
  StatsSummary,
  UserSettings,
  applyBreakAction,
  applyDeviceActive,
  applyDeviceIdle,
  applyGameState,
  createInitialState,
  getBreakDurationMs,
  tickState,
} from '@anti-eye/shared';
import type { LocalClientConfig } from './platform';

const OFFLINE_QUEUE_KEY = 'anti_eye_offline_queue_v1';
const OFFLINE_SEGMENTS_KEY = 'anti_eye_offline_segments_v1';

interface OfflineSegmentItem {
  id: string;
  deviceId: string;
  platform: string;
  startedAtMs: number;
  endedAtMs: number;
  source: 'offline_sync';
}

export type ConnectionStatus = 'connecting' | 'connected' | 'offline';

export interface SyncClientListeners {
  onStatus: (status: ConnectionStatus, rttMs: number | null, clockOffsetMs: number) => void;
  onSnapshot: (payload: {
    state: EyeStateSnapshot;
    settings?: UserSettings;
    devices: DevicePresence[];
    lanUrls?: string[];
  }) => void;
  onBreakTrigger: (payload: {
    targetDeviceId: string | null;
    breakType: 'short' | 'long';
    durationSec: number;
    reminderMode: 'gentle' | 'strict';
    afterGame?: boolean;
    state: EyeStateSnapshot;
  }) => void;
}

function makeEventId(): string {
  return `evt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export class AntiEyeSyncClient {
  private ws: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private heartbeatTimer: number | null = null;
  private offlineTickTimer: number | null = null;
  private reconnectAttempt = 0;
  private destroyed = false;

  private clockOffsetMs = 0;
  private lastRttMs: number | null = null;
  private isLocalActive = true;
  private offlineSegStartMs: number | null = null;

  private localState: EyeStateSnapshot = createInitialState();
  private localSettings: UserSettings = { ...DEFAULT_SETTINGS };
  private localDevices: DevicePresence[] = [];

  constructor(
    private config: LocalClientConfig,
    private listeners: SyncClientListeners,
    private options: { passivePresence?: boolean } = {},
  ) {}

  getSyncedNowMs(): number {
    return Date.now() + this.clockOffsetMs;
  }

  updateConfig(next: LocalClientConfig): void {
    const changedEndpoint =
      next.serverUrl !== this.config.serverUrl || next.syncKey !== this.config.syncKey;
    this.config = next;
    if (changedEndpoint) {
      this.reconnectNow();
    } else {
      this.sendHello();
    }
  }

  connect(): void {
    this.destroyed = false;
    this.openSocket();
    this.startHeartbeat();
    this.startOfflineTickFallback();
  }

  disconnect(): void {
    this.destroyed = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    if (this.offlineTickTimer) clearInterval(this.offlineTickTimer);
    if (this.ws) {
      this.ws.onclose = null;
      this.ws.close();
      this.ws = null;
    }
  }

  reconnectNow(): void {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.ws) {
      this.ws.onclose = null;
      this.ws.close();
      this.ws = null;
    }
    this.reconnectAttempt = 0;
    this.openSocket();
  }

  private buildWsUrl(): string {
    const base = this.config.serverUrl.replace(/^http/i, 'ws').replace(/\/+$/, '');
    return `${base}/ws?syncKey=${encodeURIComponent(this.config.syncKey)}`;
  }

  private openSocket(): void {
    if (this.destroyed) return;
    if (!this.config.serverUrl || !/^https?:\/\//i.test(this.config.serverUrl)) {
      this.listeners.onStatus('offline', null, this.clockOffsetMs);
      return;
    }
    this.listeners.onStatus('connecting', this.lastRttMs, this.clockOffsetMs);

    try {
      const ws = new WebSocket(this.buildWsUrl());
      this.ws = ws;

      ws.onopen = () => {
        this.reconnectAttempt = 0;
        this.listeners.onStatus('connected', this.lastRttMs, this.clockOffsetMs);
        this.sendPing();
        this.sendHello();
        this.flushOfflineQueue().catch(() => {});
      };

      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data)) as ServerWsMessage;
          this.handleMessage(msg);
        } catch {
          // ignore malformed
        }
      };

      ws.onerror = () => {
        // handled by onclose
      };

      ws.onclose = () => {
        if (this.destroyed) return;
        this.listeners.onStatus('offline', null, this.clockOffsetMs);
        const delay = Math.min(15_000, 1000 * Math.pow(1.6, this.reconnectAttempt));
        this.reconnectAttempt += 1;
        this.reconnectTimer = window.setTimeout(() => this.openSocket(), delay);
      };
    } catch {
      this.listeners.onStatus('offline', null, this.clockOffsetMs);
      this.reconnectTimer = window.setTimeout(() => this.openSocket(), 4000);
    }
  }

  private handleMessage(msg: ServerWsMessage): void {
    if (msg.type === 'pong') {
      const now = Date.now();
      const rtt = Math.max(0, now - msg.clientTsMs);
      this.lastRttMs = rtt;
      this.clockOffsetMs = Math.round(msg.serverTimeMs - (msg.clientTsMs + rtt / 2));
      this.listeners.onStatus('connected', this.lastRttMs, this.clockOffsetMs);
      return;
    }

    if (msg.type === 'welcome') {
      this.localState = msg.state;
      this.localSettings = msg.settings;
      this.localDevices = msg.devices;
      this.listeners.onSnapshot({
        state: msg.state,
        settings: msg.settings,
        devices: msg.devices,
        lanUrls: msg.lanUrls,
      });
      return;
    }

    if (msg.type === 'state.updated') {
      this.localState = msg.state;
      this.localDevices = msg.devices;
      this.listeners.onSnapshot({
        state: msg.state,
        devices: msg.devices,
      });
      return;
    }

    if (msg.type === 'settings.updated') {
      this.localSettings = msg.settings;
      this.listeners.onSnapshot({
        state: this.localState,
        settings: msg.settings,
        devices: this.localDevices,
      });
      return;
    }

    if (msg.type === 'break.trigger') {
      this.localState = msg.state;
      this.listeners.onBreakTrigger({
        targetDeviceId: msg.targetDeviceId,
        breakType: msg.breakType,
        durationSec: msg.durationSec,
        reminderMode: msg.reminderMode,
        afterGame: msg.afterGame,
        state: msg.state,
      });
    }
  }

  private sendRaw(msg: ClientWsMessage): boolean {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
      return true;
    }
    return false;
  }

  private sendPing(): void {
    this.sendRaw({ type: 'ping', clientTsMs: Date.now() });
  }

  private sendHello(): void {
    // 在 Android 原生 APK 中，由后台原生 EyeGuardService 统一持有活跃租约，
    // WebView 仅作为展示与操作面板接入（不重复抢占活跃状态或切后台发 idle）
    if (this.options.passivePresence) {
      return;
    }
    this.sendRaw({
      type: 'hello',
      deviceId: this.config.deviceId,
      deviceName: this.config.deviceName,
      platform: this.config.platform,
      isActive: this.isLocalActive,
      clientTsMs: this.getSyncedNowMs(),
    });
  }

  private startHeartbeat(): void {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = window.setInterval(() => {
      if (this.ws?.readyState === WebSocket.OPEN) {
        this.sendPing();
        if (this.isLocalActive && !this.options.passivePresence) {
          this.reportActive();
        }
      }
    }, 30_000);
  }

  /**
   * 断网离线兜底滴答：离线时依然按本地状态机准时触发 BREAK_DUE 和休息倒计时结束
   */
  private startOfflineTickFallback(): void {
    if (this.offlineTickTimer) clearInterval(this.offlineTickTimer);
    this.offlineTickTimer = window.setInterval(() => {
      if (this.ws?.readyState === WebSocket.OPEN) return;
      const nowMs = this.getSyncedNowMs();
      const res = tickState(this.localState, this.localDevices, this.localSettings, nowMs);
      if (res.changed) {
        this.localState = res.state;
        this.localDevices = res.devices;
        if (res.breakTriggered) {
          this.listeners.onBreakTrigger({
            targetDeviceId: this.config.deviceId,
            breakType: res.state.currentBreakType,
            durationSec: Math.round(
              getBreakDurationMs(res.state.currentBreakType, this.localSettings) / 1000,
            ),
            reminderMode: this.localSettings.reminderMode,
            state: res.state,
          });
        }
        this.listeners.onSnapshot({
          state: res.state,
          devices: res.devices,
        });
      }
    }, 1000);
  }

  reportActive(): void {
    this.isLocalActive = true;
    const nowMs = this.getSyncedNowMs();
    const eventId = makeEventId();
    const sent = this.sendRaw({
      type: 'device.active',
      eventId,
      deviceId: this.config.deviceId,
      deviceName: this.config.deviceName,
      platform: this.config.platform,
      clientTsMs: nowMs,
    });
    if (!sent) {
      if (this.offlineSegStartMs === null) {
        this.offlineSegStartMs = nowMs;
      }
      this.enqueueOffline({
        eventId,
        type: 'device.active',
        deviceId: this.config.deviceId,
        deviceName: this.config.deviceName,
        platform: this.config.platform,
        clientTsMs: nowMs,
      });
      // 本地离线降级演算，确保断网也能继续计时
      const res = applyDeviceActive(this.localState, this.localDevices, this.localSettings, {
        deviceId: this.config.deviceId,
        deviceName: this.config.deviceName,
        platform: this.config.platform,
        nowMs,
      });
      this.localState = res.state;
      this.localDevices = res.devices;
      this.listeners.onSnapshot({ state: res.state, devices: res.devices });
    }
  }

  reportIdle(lastInputAtMs: number): void {
    this.isLocalActive = false;
    const nowMs = this.getSyncedNowMs();
    const calibratedInput = lastInputAtMs + this.clockOffsetMs;
    const eventId = makeEventId();
    const sent = this.sendRaw({
      type: 'device.idle',
      eventId,
      deviceId: this.config.deviceId,
      lastInputAtMs: calibratedInput,
      clientTsMs: nowMs,
    });
    if (!sent) {
      if (this.offlineSegStartMs !== null && calibratedInput > this.offlineSegStartMs + 3000) {
        this.enqueueOfflineSegment({
          id: `web_seg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
          deviceId: this.config.deviceId,
          platform: this.config.platform,
          startedAtMs: this.offlineSegStartMs,
          endedAtMs: calibratedInput,
          source: 'offline_sync',
        });
      }
      this.offlineSegStartMs = null;
      this.enqueueOffline({
        eventId,
        type: 'device.idle',
        deviceId: this.config.deviceId,
        lastInputAtMs: calibratedInput,
        clientTsMs: nowMs,
      });
      const res = applyDeviceIdle(this.localState, this.localDevices, this.localSettings, {
        deviceId: this.config.deviceId,
        lastInputAtMs: calibratedInput,
        nowMs,
      });
      this.localState = res.state;
      this.localDevices = res.devices;
      this.listeners.onSnapshot({ state: res.state, devices: res.devices });
    }
  }

  reportGameState(inGame: boolean, gameName: string | null): void {
    const nowMs = this.getSyncedNowMs();
    const sent = this.sendRaw({
      type: 'device.game_state',
      deviceId: this.config.deviceId,
      inGame,
      gameName,
      clientTsMs: nowMs,
    });
    if (!sent) {
      const res = applyGameState(this.localState, this.localDevices, this.localSettings, {
        deviceId: this.config.deviceId,
        inGame,
        gameName,
        nowMs,
      });
      if (res.changed) {
        this.localState = res.state;
        this.localDevices = res.devices;
        if (res.breakTriggered) {
          this.listeners.onBreakTrigger({
            targetDeviceId: this.config.deviceId,
            breakType: res.state.currentBreakType,
            durationSec: Math.round(
              getBreakDurationMs(res.state.currentBreakType, this.localSettings) / 1000,
            ),
            reminderMode: this.localSettings.reminderMode,
            afterGame: res.afterGame,
            state: res.state,
          });
        }
        this.listeners.onSnapshot({ state: res.state, devices: res.devices });
      }
    }
  }

  sendBreakAction(action: BreakActionType, snoozeSec?: number): void {
    const nowMs = this.getSyncedNowMs();
    const eventId = makeEventId();
    const sent = this.sendRaw({
      type: 'break.action',
      eventId,
      deviceId: this.config.deviceId,
      action,
      snoozeSec,
      clientTsMs: nowMs,
    });
    if (!sent) {
      this.enqueueOffline({
        eventId,
        type: 'break.action',
        deviceId: this.config.deviceId,
        action,
        snoozeSec,
        clientTsMs: nowMs,
      });
      const res = applyBreakAction(this.localState, this.localDevices, this.localSettings, {
        deviceId: this.config.deviceId,
        action,
        snoozeSec,
        nowMs,
      });
      this.localState = res.state;
      this.localDevices = res.devices;
      this.listeners.onSnapshot({ state: res.state, devices: res.devices });
    }
  }

  private enqueueOffline(ev: OfflineEventItem): void {
    try {
      const existing = JSON.parse(localStorage.getItem(OFFLINE_QUEUE_KEY) || '[]') as OfflineEventItem[];
      existing.push(ev);
      // 最多缓存 200 条防爆存储
      localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(existing.slice(-200)));
    } catch {
      // ignore
    }
  }

  private enqueueOfflineSegment(seg: OfflineSegmentItem): void {
    try {
      const existing = JSON.parse(localStorage.getItem(OFFLINE_SEGMENTS_KEY) || '[]') as OfflineSegmentItem[];
      existing.push(seg);
      localStorage.setItem(OFFLINE_SEGMENTS_KEY, JSON.stringify(existing.slice(-300)));
    } catch {
      // ignore
    }
  }

  private async flushOfflineQueue(): Promise<void> {
    if (this.offlineSegStartMs !== null) {
      const nowMs = this.getSyncedNowMs();
      if (nowMs > this.offlineSegStartMs + 3000) {
        this.enqueueOfflineSegment({
          id: `web_seg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
          deviceId: this.config.deviceId,
          platform: this.config.platform,
          startedAtMs: this.offlineSegStartMs,
          endedAtMs: nowMs,
          source: 'offline_sync',
        });
      }
      this.offlineSegStartMs = null;
    }

    let queue: OfflineEventItem[] = [];
    let segments: OfflineSegmentItem[] = [];
    try {
      queue = JSON.parse(localStorage.getItem(OFFLINE_QUEUE_KEY) || '[]') as OfflineEventItem[];
      segments = JSON.parse(localStorage.getItem(OFFLINE_SEGMENTS_KEY) || '[]') as OfflineSegmentItem[];
    } catch {
      return;
    }
    if (queue.length === 0 && segments.length === 0) return;

    const res = await fetch(`${this.config.serverUrl}/api/v1/sync/batch`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-sync-key': this.config.syncKey,
      },
      body: JSON.stringify({ events: queue, segments }),
    });
    if (res.ok) {
      localStorage.removeItem(OFFLINE_QUEUE_KEY);
      localStorage.removeItem(OFFLINE_SEGMENTS_KEY);
      const data = (await res.json()) as { state: EyeStateSnapshot; devices: DevicePresence[] };
      this.localState = data.state;
      this.localDevices = data.devices;
      this.listeners.onSnapshot({ state: data.state, devices: data.devices });
    }
  }

  async updateSettings(patch: Partial<UserSettings>): Promise<UserSettings> {
    this.localSettings = { ...this.localSettings, ...patch, updatedAtMs: Date.now() };
    if (!this.config.serverUrl || !/^https?:\/\//i.test(this.config.serverUrl)) {
      return this.localSettings;
    }
    const res = await fetch(`${this.config.serverUrl}/api/v1/settings`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'x-sync-key': this.config.syncKey,
      },
      body: JSON.stringify(patch),
    });
    if (!res.ok) throw new Error('保存设置失败');
    const data = (await res.json()) as { settings: UserSettings };
    this.localSettings = data.settings;
    return data.settings;
  }

  async fetchStats(): Promise<StatsSummary> {
    if (!this.config.serverUrl || !/^https?:\/\//i.test(this.config.serverUrl)) {
      throw new Error('离线单机模式');
    }
    const res = await fetch(`${this.config.serverUrl}/api/v1/stats/summary`, {
      headers: { 'x-sync-key': this.config.syncKey },
    });
    if (!res.ok) throw new Error('拉取统计数据失败');
    return (await res.json()) as StatsSummary;
  }

  async removeDevice(deviceId: string): Promise<void> {
    await fetch(`${this.config.serverUrl}/api/v1/devices/${encodeURIComponent(deviceId)}`, {
      method: 'DELETE',
      headers: { 'x-sync-key': this.config.syncKey },
    });
  }

  async exportData(): Promise<unknown> {
    const res = await fetch(`${this.config.serverUrl}/api/v1/export`, {
      headers: { 'x-sync-key': this.config.syncKey },
    });
    if (!res.ok) throw new Error('导出失败');
    return res.json();
  }
}
