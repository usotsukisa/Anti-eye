import type { WebSocket } from 'ws';
import {
  ActivitySegment,
  BreakActionType,
  ClientWsMessage,
  DEFAULT_SETTINGS,
  DevicePresence,
  EyeStateSnapshot,
  OfflineEventItem,
  PlatformType,
  ServerWsMessage,
  StatsSummary,
  UserSettings,
  applyBreakAction,
  applyDeviceActive,
  applyDeviceIdle,
  applyGameState,
  getBreakDurationMs,
  tickState,
} from '@anti-eye/shared';
import { AntiEyeStore } from './db.js';

interface ClientConnection {
  ws: WebSocket;
  roomId: string;
  deviceId: string | null;
}

interface LiveSegment {
  deviceId: string;
  platform: PlatformType;
  startedAtMs: number;
}

interface RoomRuntime {
  roomId: string;
  settings: UserSettings;
  state: EyeStateSnapshot;
  devices: DevicePresence[];
  clients: Set<ClientConnection>;
  liveSegments: Map<string, LiveSegment>; // deviceId -> active open segment
}

export class EyeStateArbiter {
  private rooms = new Map<string, RoomRuntime>();
  private tickTimer: NodeJS.Timeout | null = null;
  private lanUrlsProvider: () => string[];

  constructor(
    private store: AntiEyeStore,
    lanUrlsProvider: () => string[] = () => [],
  ) {
    this.lanUrlsProvider = lanUrlsProvider;
  }

  start(): void {
    if (this.tickTimer) return;
    this.tickTimer = setInterval(() => this.tickAllRooms(), 1000);
  }

  stop(): void {
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    // 刷盘所有正在进行的活跃片段
    const nowMs = Date.now();
    for (const room of this.rooms.values()) {
      for (const [deviceId, seg] of room.liveSegments.entries()) {
        this.store.insertActivitySegment(room.roomId, {
          deviceId,
          platform: seg.platform,
          startedAtMs: seg.startedAtMs,
          endedAtMs: nowMs,
          source: 'realtime',
        });
      }
      room.liveSegments.clear();
    }
  }

  private getRoom(roomId: string): RoomRuntime {
    let room = this.rooms.get(roomId);
    if (!room) {
      const loaded = this.store.ensureRoom(roomId);
      room = {
        roomId,
        settings: loaded.settings,
        state: loaded.state,
        devices: loaded.devices,
        clients: new Set(),
        liveSegments: new Map(),
      };
      this.rooms.set(roomId, room);
    }
    return room;
  }

  private enrichDevices(room: RoomRuntime): DevicePresence[] {
    const connectedIds = new Set<string>();
    for (const c of room.clients) {
      if (c.deviceId) connectedIds.add(c.deviceId);
    }
    return room.devices.map((d) => ({
      ...d,
      connected: connectedIds.has(d.deviceId),
    }));
  }

  private send(ws: WebSocket, msg: ServerWsMessage): void {
    if (ws.readyState === 1) {
      ws.send(JSON.stringify(msg));
    }
  }

  private broadcast(room: RoomRuntime, msg: ServerWsMessage): void {
    const payload = JSON.stringify(msg);
    for (const c of room.clients) {
      if (c.ws.readyState === 1) {
        c.ws.send(payload);
      }
    }
  }

  private persistRoom(room: RoomRuntime): void {
    this.store.saveState(room.roomId, room.state);
    this.store.saveDevices(room.roomId, room.devices);
  }

  private openLiveSegment(room: RoomRuntime, deviceId: string, platform: PlatformType, nowMs: number): void {
    if (!room.liveSegments.has(deviceId)) {
      room.liveSegments.set(deviceId, { deviceId, platform, startedAtMs: nowMs });
    }
  }

  private closeLiveSegment(room: RoomRuntime, deviceId: string, endedAtMs: number): void {
    const seg = room.liveSegments.get(deviceId);
    if (seg) {
      if (endedAtMs > seg.startedAtMs + 1000) {
        this.store.insertActivitySegment(room.roomId, {
          deviceId: seg.deviceId,
          platform: seg.platform,
          startedAtMs: seg.startedAtMs,
          endedAtMs,
          source: 'realtime',
        });
      }
      room.liveSegments.delete(deviceId);
    }
  }

  attachClient(ws: WebSocket, roomId: string): ClientConnection {
    const room = this.getRoom(roomId);
    const conn: ClientConnection = { ws, roomId, deviceId: null };
    room.clients.add(conn);

    this.send(ws, {
      type: 'welcome',
      serverTimeMs: Date.now(),
      state: room.state,
      settings: room.settings,
      devices: this.enrichDevices(room),
      lanUrls: this.lanUrlsProvider(),
    });

    return conn;
  }

  detachClient(conn: ClientConnection): void {
    const room = this.rooms.get(conn.roomId);
    if (!room) return;
    room.clients.delete(conn);
    this.broadcast(room, {
      type: 'state.updated',
      serverTimeMs: Date.now(),
      state: room.state,
      devices: this.enrichDevices(room),
    });
  }

  handleClientMessage(conn: ClientConnection, msg: ClientWsMessage): void {
    const room = this.getRoom(conn.roomId);
    const nowMs = Date.now();

    if (msg.type === 'ping') {
      this.send(conn.ws, {
        type: 'pong',
        clientTsMs: msg.clientTsMs,
        serverTimeMs: nowMs,
      });
      return;
    }

    if (msg.type === 'hello') {
      conn.deviceId = msg.deviceId;
      const existing = room.devices.find((d) => d.deviceId === msg.deviceId);
      if (!existing) {
        room.devices.push({
          deviceId: msg.deviceId,
          deviceName: msg.deviceName,
          platform: msg.platform,
          isActive: false,
          connected: true,
          lastInputAtMs: nowMs,
          leaseExpiresAtMs: 0,
          lastSeenAtMs: nowMs,
        });
      } else {
        existing.deviceName = msg.deviceName;
        existing.platform = msg.platform;
        existing.lastSeenAtMs = nowMs;
      }

      if (msg.isActive) {
        const res = applyDeviceActive(room.state, room.devices, room.settings, {
          deviceId: msg.deviceId,
          deviceName: msg.deviceName,
          platform: msg.platform,
          nowMs,
        });
        room.state = res.state;
        room.devices = res.devices;
        this.openLiveSegment(room, msg.deviceId, msg.platform, nowMs);
        if (res.breakRecord) {
          this.store.insertBreakRecord(room.roomId, res.breakRecord);
        }
      }

      this.persistRoom(room);
      this.broadcast(room, {
        type: 'state.updated',
        serverTimeMs: nowMs,
        state: room.state,
        devices: this.enrichDevices(room),
      });
      return;
    }

    if (msg.type === 'device.active') {
      conn.deviceId = msg.deviceId;
      const res = applyDeviceActive(room.state, room.devices, room.settings, {
        deviceId: msg.deviceId,
        deviceName: msg.deviceName,
        platform: msg.platform,
        nowMs,
      });
      room.state = res.state;
      room.devices = res.devices;
      const dev = room.devices.find((d) => d.deviceId === msg.deviceId);
      this.openLiveSegment(room, msg.deviceId, dev?.platform ?? msg.platform ?? 'web', nowMs);
      if (res.breakRecord) {
        this.store.insertBreakRecord(room.roomId, res.breakRecord);
      }
      this.persistRoom(room);
      if (res.changed) {
        this.broadcast(room, {
          type: 'state.updated',
          serverTimeMs: nowMs,
          state: room.state,
          devices: this.enrichDevices(room),
        });
      }
      return;
    }

    if (msg.type === 'device.idle') {
      const res = applyDeviceIdle(room.state, room.devices, room.settings, {
        deviceId: msg.deviceId,
        lastInputAtMs: msg.lastInputAtMs,
        nowMs,
      });
      room.state = res.state;
      room.devices = res.devices;
      this.closeLiveSegment(room, msg.deviceId, Math.min(nowMs, msg.lastInputAtMs || nowMs));
      this.persistRoom(room);
      if (res.changed) {
        this.broadcast(room, {
          type: 'state.updated',
          serverTimeMs: nowMs,
          state: room.state,
          devices: this.enrichDevices(room),
        });
      }
      return;
    }

    if (msg.type === 'break.action') {
      this.performBreakAction(room.roomId, msg.deviceId, msg.action, msg.snoozeSec, nowMs);
      return;
    }

    if (msg.type === 'device.game_state') {
      const res = applyGameState(room.state, room.devices, room.settings, {
        deviceId: msg.deviceId,
        inGame: Boolean(msg.inGame),
        gameName: msg.gameName ?? null,
        nowMs,
      });
      if (res.changed) {
        room.state = res.state;
        room.devices = res.devices;
        this.persistRoom(room);

        if (res.breakTriggered) {
          this.broadcast(room, {
            type: 'break.trigger',
            serverTimeMs: nowMs,
            targetDeviceId: room.state.primaryDeviceId,
            breakType: room.state.currentBreakType,
            durationSec: Math.round(
              getBreakDurationMs(room.state.currentBreakType, room.settings) / 1000,
            ),
            reminderMode: room.settings.reminderMode,
            afterGame: res.afterGame,
            state: room.state,
          });
        }

        this.broadcast(room, {
          type: 'state.updated',
          serverTimeMs: nowMs,
          state: room.state,
          devices: this.enrichDevices(room),
        });
      }
    }
  }

  performBreakAction(
    roomId: string,
    deviceId: string,
    action: BreakActionType,
    snoozeSec?: number,
    nowMs: number = Date.now(),
  ): EyeStateSnapshot {
    const room = this.getRoom(roomId);
    const res = applyBreakAction(room.state, room.devices, room.settings, {
      deviceId,
      action,
      snoozeSec,
      nowMs,
    });
    room.state = res.state;
    room.devices = res.devices;
    if (res.breakRecord) {
      this.store.insertBreakRecord(room.roomId, res.breakRecord);
    }
    this.persistRoom(room);
    this.broadcast(room, {
      type: 'state.updated',
      serverTimeMs: nowMs,
      state: room.state,
      devices: this.enrichDevices(room),
    });
    return room.state;
  }

  getRoomSnapshot(roomId: string): {
    state: EyeStateSnapshot;
    settings: UserSettings;
    devices: DevicePresence[];
  } {
    const room = this.getRoom(roomId);
    return {
      state: room.state,
      settings: room.settings,
      devices: this.enrichDevices(room),
    };
  }

  updateSettings(roomId: string, patch: Partial<UserSettings>): UserSettings {
    const room = this.getRoom(roomId);
    const nowMs = Date.now();
    const merged: UserSettings = {
      ...DEFAULT_SETTINGS,
      ...room.settings,
      ...patch,
      updatedAtMs: nowMs,
    };
    // 边界合法性校验
    merged.workDurationSec = Math.max(60, Math.min(7200, Math.round(merged.workDurationSec)));
    merged.shortBreakSec = Math.max(5, Math.min(600, Math.round(merged.shortBreakSec)));
    merged.longBreakSec = Math.max(30, Math.min(1800, Math.round(merged.longBreakSec)));
    merged.cyclesPerLongBreak = Math.max(1, Math.min(12, Math.round(merged.cyclesPerLongBreak)));
    merged.autoResetIdleSec = Math.max(10, Math.min(600, Math.round(merged.autoResetIdleSec)));
    merged.idleDetectSec = Math.max(15, Math.min(600, Math.round(merged.idleDetectSec)));
    merged.gameResumeDelaySec = Math.max(0, Math.min(30, Math.round(merged.gameResumeDelaySec ?? 3)));
    if (Array.isArray(merged.gameProcesses)) {
      merged.gameProcesses = merged.gameProcesses
        .map((p) => String(p).trim().replace(/\.exe$/i, ''))
        .filter(Boolean)
        .slice(0, 100);
    }

    room.settings = merged;
    this.store.saveSettings(roomId, merged);

    // 若当前处于 ACTIVE，根据新工作时长重算 nextBreakAtMs
    if (room.state.phase === 'ACTIVE' && room.state.activeSegmentStartMs !== null) {
      const elapsed =
        room.state.accumulatedActiveMs + Math.max(0, nowMs - room.state.activeSegmentStartMs);
      const remaining = Math.max(1000, merged.workDurationSec * 1000 - elapsed);
      room.state = {
        ...room.state,
        nextBreakAtMs: nowMs + remaining,
        version: room.state.version + 1,
        updatedAtMs: nowMs,
      };
      this.store.saveState(roomId, room.state);
    }

    this.broadcast(room, {
      type: 'settings.updated',
      serverTimeMs: nowMs,
      settings: merged,
    });
    this.broadcast(room, {
      type: 'state.updated',
      serverTimeMs: nowMs,
      state: room.state,
      devices: this.enrichDevices(room),
    });

    return merged;
  }

  removeDevice(roomId: string, deviceId: string): void {
    const room = this.getRoom(roomId);
    const nowMs = Date.now();
    this.closeLiveSegment(room, deviceId, nowMs);
    const idleRes = applyDeviceIdle(room.state, room.devices, room.settings, {
      deviceId,
      nowMs,
    });
    room.state = idleRes.state;
    room.devices = idleRes.devices.filter((d) => d.deviceId !== deviceId);
    this.store.deleteDevice(roomId, deviceId);
    this.persistRoom(room);
    this.broadcast(room, {
      type: 'state.updated',
      serverTimeMs: nowMs,
      state: room.state,
      devices: this.enrichDevices(room),
    });
  }

  processOfflineBatch(
    roomId: string,
    events: OfflineEventItem[],
    segments: Array<Omit<ActivitySegment, 'id'> & { id?: string }>,
  ): EyeStateSnapshot {
    const room = this.getRoom(roomId);
    const nowMs = Date.now();

    for (const seg of segments) {
      this.store.insertActivitySegment(roomId, { ...seg, source: 'offline_sync' });
    }

    const sorted = [...events].sort((a, b) => a.clientTsMs - b.clientTsMs);
    let anyChanged = false;
    for (const ev of sorted) {
      if (this.store.hasProcessedEvent(roomId, ev.eventId)) continue;
      this.store.markEventProcessed(roomId, ev.eventId, nowMs);

      const ts = Math.min(nowMs, ev.clientTsMs);
      if (ev.type === 'device.active') {
        const res = applyDeviceActive(room.state, room.devices, room.settings, {
          deviceId: ev.deviceId,
          deviceName: ev.deviceName,
          platform: ev.platform,
          nowMs: ts,
        });
        room.state = res.state;
        room.devices = res.devices;
        if (res.breakRecord) this.store.insertBreakRecord(roomId, res.breakRecord);
        anyChanged = anyChanged || res.changed;
      } else if (ev.type === 'device.idle') {
        const res = applyDeviceIdle(room.state, room.devices, room.settings, {
          deviceId: ev.deviceId,
          lastInputAtMs: ev.lastInputAtMs ?? ts,
          nowMs: ts,
        });
        room.state = res.state;
        room.devices = res.devices;
        anyChanged = anyChanged || res.changed;
      } else if (ev.type === 'break.action' && ev.action) {
        const res = applyBreakAction(room.state, room.devices, room.settings, {
          deviceId: ev.deviceId,
          action: ev.action,
          snoozeSec: ev.snoozeSec,
          nowMs: ts,
        });
        room.state = res.state;
        room.devices = res.devices;
        if (res.breakRecord) this.store.insertBreakRecord(roomId, res.breakRecord);
        anyChanged = anyChanged || res.changed;
      }
    }

    if (anyChanged) {
      this.persistRoom(room);
      this.broadcast(room, {
        type: 'state.updated',
        serverTimeMs: nowMs,
        state: room.state,
        devices: this.enrichDevices(room),
      });
    }
    return room.state;
  }

  getStatsSummary(roomId: string): StatsSummary {
    const room = this.getRoom(roomId);
    const nowMs = Date.now();
    const live = Array.from(room.liveSegments.values()).map((s) => ({
      deviceId: s.deviceId,
      platform: s.platform,
      startedAtMs: s.startedAtMs,
      endedAtMs: nowMs,
    }));
    return this.store.getStatsSummary(roomId, nowMs, live);
  }

  exportData(roomId: string): Record<string, unknown> {
    return this.store.exportRoomData(roomId);
  }

  private tickAllRooms(): void {
    const nowMs = Date.now();
    for (const room of this.rooms.values()) {
      const prevActiveIds = new Set(room.state.activeDeviceIds);
      const res = tickState(room.state, room.devices, room.settings, nowMs);

      if (res.changed) {
        room.state = res.state;
        room.devices = res.devices;

        // 关闭因租约过期而离开活跃的设备段
        const nextActiveIds = new Set(room.state.activeDeviceIds);
        for (const id of prevActiveIds) {
          if (!nextActiveIds.has(id)) {
            const dev = room.devices.find((d) => d.deviceId === id);
            this.closeLiveSegment(room, id, dev?.lastInputAtMs || nowMs);
          }
        }

        if (res.breakRecord) {
          this.store.insertBreakRecord(room.roomId, res.breakRecord);
        }

        this.persistRoom(room);

        if (res.breakTriggered) {
          this.broadcast(room, {
            type: 'break.trigger',
            serverTimeMs: nowMs,
            targetDeviceId: room.state.primaryDeviceId,
            breakType: room.state.currentBreakType,
            durationSec: Math.round(
              getBreakDurationMs(room.state.currentBreakType, room.settings) / 1000,
            ),
            reminderMode: room.settings.reminderMode,
            state: room.state,
          });
        }

        this.broadcast(room, {
          type: 'state.updated',
          serverTimeMs: nowMs,
          state: room.state,
          devices: this.enrichDevices(room),
        });
      }
    }
  }
}
