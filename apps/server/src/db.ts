import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  ActivitySegment,
  BreakRecord,
  DEFAULT_SETTINGS,
  DailyStatItem,
  DevicePresence,
  EyeStateSnapshot,
  PlatformType,
  StatsSummary,
  UserSettings,
  createInitialState,
  mergeActivityIntervals,
} from '@anti-eye/shared';

export function hashSyncKey(syncKey: string): string {
  const normalized = (syncKey || 'default-anti-eye').trim();
  return crypto.createHash('sha256').update(`anti-eye-room:${normalized}`).digest('hex').slice(0, 32);
}

function toDateKey(tsMs: number): string {
  const d = new Date(tsMs);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export class AntiEyeStore {
  private db: DatabaseSync;

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS rooms (
        room_id TEXT PRIMARY KEY,
        settings_json TEXT NOT NULL,
        state_json TEXT NOT NULL,
        updated_at_ms INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS devices (
        room_id TEXT NOT NULL,
        device_id TEXT NOT NULL,
        device_name TEXT NOT NULL,
        platform TEXT NOT NULL,
        is_active INTEGER NOT NULL DEFAULT 0,
        last_input_at_ms INTEGER NOT NULL DEFAULT 0,
        lease_expires_at_ms INTEGER NOT NULL DEFAULT 0,
        last_seen_at_ms INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (room_id, device_id)
      );

      CREATE TABLE IF NOT EXISTS activity_segments (
        id TEXT PRIMARY KEY,
        room_id TEXT NOT NULL,
        device_id TEXT NOT NULL,
        platform TEXT NOT NULL,
        started_at_ms INTEGER NOT NULL,
        ended_at_ms INTEGER NOT NULL,
        source TEXT NOT NULL DEFAULT 'realtime'
      );
      CREATE INDEX IF NOT EXISTS idx_seg_room_time
        ON activity_segments(room_id, started_at_ms, ended_at_ms);

      CREATE TABLE IF NOT EXISTS break_records (
        id TEXT PRIMARY KEY,
        room_id TEXT NOT NULL,
        device_id TEXT,
        break_type TEXT NOT NULL,
        scheduled_at_ms INTEGER NOT NULL,
        completed_at_ms INTEGER,
        duration_sec INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_break_room_time
        ON break_records(room_id, scheduled_at_ms);

      CREATE TABLE IF NOT EXISTS processed_events (
        room_id TEXT NOT NULL,
        event_id TEXT NOT NULL,
        created_at_ms INTEGER NOT NULL,
        PRIMARY KEY (room_id, event_id)
      );
    `);
  }

  close(): void {
    this.db.close();
  }

  ensureRoom(roomId: string, nowMs: number = Date.now()): {
    settings: UserSettings;
    state: EyeStateSnapshot;
    devices: DevicePresence[];
  } {
    const row = this.db
      .prepare('SELECT settings_json, state_json FROM rooms WHERE room_id = ?')
      .get(roomId) as { settings_json: string; state_json: string } | undefined;

    if (!row) {
      const settings: UserSettings = { ...DEFAULT_SETTINGS, updatedAtMs: nowMs };
      const state: EyeStateSnapshot = createInitialState(nowMs);
      this.db
        .prepare(
          'INSERT INTO rooms (room_id, settings_json, state_json, updated_at_ms) VALUES (?, ?, ?, ?)',
        )
        .run(roomId, JSON.stringify(settings), JSON.stringify(state), nowMs);
      return { settings, state, devices: [] };
    }

    const settings: UserSettings = { ...DEFAULT_SETTINGS, ...JSON.parse(row.settings_json) };
    const state: EyeStateSnapshot = { ...createInitialState(nowMs), ...JSON.parse(row.state_json) };
    const devices = this.getDevices(roomId);
    return { settings, state, devices };
  }

  listAllRoomIds(): string[] {
    const rows = this.db.prepare('SELECT room_id FROM rooms').all() as { room_id: string }[];
    return rows.map((r) => r.room_id);
  }

  saveState(roomId: string, state: EyeStateSnapshot): void {
    this.db
      .prepare('UPDATE rooms SET state_json = ?, updated_at_ms = ? WHERE room_id = ?')
      .run(JSON.stringify(state), state.updatedAtMs, roomId);
  }

  saveSettings(roomId: string, settings: UserSettings): void {
    this.ensureRoom(roomId, settings.updatedAtMs);
    this.db
      .prepare('UPDATE rooms SET settings_json = ?, updated_at_ms = ? WHERE room_id = ?')
      .run(JSON.stringify(settings), settings.updatedAtMs, roomId);
  }

  getDevices(roomId: string): DevicePresence[] {
    const rows = this.db
      .prepare(
        `SELECT device_id, device_name, platform, is_active, last_input_at_ms, lease_expires_at_ms, last_seen_at_ms
         FROM devices WHERE room_id = ? ORDER BY last_seen_at_ms DESC`,
      )
      .all(roomId) as Array<{
      device_id: string;
      device_name: string;
      platform: PlatformType;
      is_active: number;
      last_input_at_ms: number;
      lease_expires_at_ms: number;
      last_seen_at_ms: number;
    }>;

    return rows.map((r) => ({
      deviceId: r.device_id,
      deviceName: r.device_name,
      platform: r.platform,
      isActive: Boolean(r.is_active),
      connected: false,
      lastInputAtMs: r.last_input_at_ms,
      leaseExpiresAtMs: r.lease_expires_at_ms,
      lastSeenAtMs: r.last_seen_at_ms,
    }));
  }

  saveDevices(roomId: string, devices: DevicePresence[]): void {
    const stmt = this.db.prepare(`
      INSERT INTO devices (room_id, device_id, device_name, platform, is_active, last_input_at_ms, lease_expires_at_ms, last_seen_at_ms)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(room_id, device_id) DO UPDATE SET
        device_name = excluded.device_name,
        platform = excluded.platform,
        is_active = excluded.is_active,
        last_input_at_ms = excluded.last_input_at_ms,
        lease_expires_at_ms = excluded.lease_expires_at_ms,
        last_seen_at_ms = excluded.last_seen_at_ms
    `);
    for (const d of devices) {
      stmt.run(
        roomId,
        d.deviceId,
        d.deviceName,
        d.platform,
        d.isActive ? 1 : 0,
        d.lastInputAtMs,
        d.leaseExpiresAtMs,
        d.lastSeenAtMs,
      );
    }
  }

  deleteDevice(roomId: string, deviceId: string): void {
    this.db.prepare('DELETE FROM devices WHERE room_id = ? AND device_id = ?').run(roomId, deviceId);
  }

  hasProcessedEvent(roomId: string, eventId: string): boolean {
    const row = this.db
      .prepare('SELECT 1 FROM processed_events WHERE room_id = ? AND event_id = ?')
      .get(roomId, eventId);
    return Boolean(row);
  }

  markEventProcessed(roomId: string, eventId: string, nowMs: number): void {
    this.db
      .prepare(
        'INSERT OR IGNORE INTO processed_events (room_id, event_id, created_at_ms) VALUES (?, ?, ?)',
      )
      .run(roomId, eventId, nowMs);
  }

  insertActivitySegment(roomId: string, seg: Omit<ActivitySegment, 'id'> & { id?: string }): void {
    if (seg.endedAtMs <= seg.startedAtMs) return;
    const id = seg.id ?? crypto.randomUUID();
    this.db
      .prepare(
        `INSERT OR IGNORE INTO activity_segments (id, room_id, device_id, platform, started_at_ms, ended_at_ms, source)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, roomId, seg.deviceId, seg.platform, seg.startedAtMs, seg.endedAtMs, seg.source);
  }

  insertBreakRecord(roomId: string, rec: Omit<BreakRecord, 'id'> & { id?: string }): void {
    const id = rec.id ?? crypto.randomUUID();
    this.db
      .prepare(
        `INSERT INTO break_records (id, room_id, device_id, break_type, scheduled_at_ms, completed_at_ms, duration_sec, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        roomId,
        rec.deviceId,
        rec.breakType,
        rec.scheduledAtMs,
        rec.completedAtMs,
        rec.durationSec,
        rec.status,
      );
  }

  getStatsSummary(
    roomId: string,
    nowMs: number = Date.now(),
    liveSegments: Array<{ deviceId: string; platform: PlatformType; startedAtMs: number; endedAtMs: number }> = [],
  ): StatsSummary {
    const todayStart = new Date(nowMs);
    todayStart.setHours(0, 0, 0, 0);
    const start7DaysMs = todayStart.getTime() - 6 * 24 * 60 * 60 * 1000;

    const segRows = this.db
      .prepare(
        `SELECT device_id, platform, started_at_ms, ended_at_ms
         FROM activity_segments
         WHERE room_id = ? AND ended_at_ms >= ?`,
      )
      .all(roomId, start7DaysMs) as Array<{
      device_id: string;
      platform: PlatformType;
      started_at_ms: number;
      ended_at_ms: number;
    }>;

    const breakRows = this.db
      .prepare(
        `SELECT break_type, scheduled_at_ms, completed_at_ms, duration_sec, status
         FROM break_records
         WHERE room_id = ? AND scheduled_at_ms >= ?`,
      )
      .all(roomId, start7DaysMs) as Array<{
      break_type: string;
      scheduled_at_ms: number;
      completed_at_ms: number | null;
      duration_sec: number;
      status: string;
    }>;

    const allSegs = [
      ...segRows.map((r) => ({
        platform: r.platform,
        startedAtMs: r.started_at_ms,
        endedAtMs: r.ended_at_ms,
      })),
      ...liveSegments
        .filter((s) => s.endedAtMs > s.startedAtMs)
        .map((s) => ({
          platform: s.platform,
          startedAtMs: s.startedAtMs,
          endedAtMs: s.endedAtMs,
        })),
    ];

    const last7Days: DailyStatItem[] = [];

    for (let offset = 6; offset >= 0; offset--) {
      const dayStartMs = todayStart.getTime() - offset * 24 * 60 * 60 * 1000;
      const dayEndMs = dayStartMs + 24 * 60 * 60 * 1000;
      const dateKey = toDateKey(dayStartMs);

      const clippedAll: Array<{ startedAtMs: number; endedAtMs: number; platform: PlatformType }> = [];
      for (const s of allSegs) {
        if (s.endedAtMs <= dayStartMs || s.startedAtMs >= dayEndMs) continue;
        clippedAll.push({
          startedAtMs: Math.max(dayStartMs, s.startedAtMs),
          endedAtMs: Math.min(dayEndMs, s.endedAtMs),
          platform: s.platform,
        });
      }

      const desktopSegs = clippedAll.filter((s) =>
        s.platform === 'windows' || s.platform === 'macos' || s.platform === 'linux',
      );
      const mobileSegs = clippedAll.filter((s) =>
        s.platform === 'android' || s.platform === 'ios' || s.platform === 'web',
      );

      const mergedAll = mergeActivityIntervals(clippedAll);
      const mergedDesktop = mergeActivityIntervals(desktopSegs);
      const mergedMobile = mergeActivityIntervals(mobileSegs);

      const dayBreaks = breakRows.filter(
        (b) => b.scheduled_at_ms >= dayStartMs && b.scheduled_at_ms < dayEndMs,
      );

      last7Days.push({
        date: dateKey,
        deduplicatedActiveSec: Math.round(mergedAll.totalMs / 1000),
        desktopActiveSec: Math.round(mergedDesktop.totalMs / 1000),
        mobileActiveSec: Math.round(mergedMobile.totalMs / 1000),
        completedBreaks: dayBreaks.filter((b) => b.status === 'completed').length,
        autoRestedBreaks: dayBreaks.filter((b) => b.status === 'auto_rested').length,
        skippedBreaks: dayBreaks.filter((b) => b.status === 'skipped').length,
        snoozedCount: dayBreaks.filter((b) => b.status === 'snoozed').length,
        longestContinuousSec: Math.round(mergedAll.longestMs / 1000),
      });
    }

    const today = last7Days[last7Days.length - 1];
    const totalDone = last7Days.reduce((acc, d) => acc + d.completedBreaks + d.autoRestedBreaks, 0);
    const totalSkipped = last7Days.reduce((acc, d) => acc + d.skippedBreaks, 0);
    const complianceRate =
      totalDone + totalSkipped > 0 ? Math.round((totalDone / (totalDone + totalSkipped)) * 100) : 100;

    let streakDays = 0;
    for (let i = last7Days.length - 1; i >= 0; i--) {
      const d = last7Days[i];
      if (d.completedBreaks + d.autoRestedBreaks > 0 || (i === last7Days.length - 1 && d.deduplicatedActiveSec > 0)) {
        streakDays += 1;
      } else if (i < last7Days.length - 1) {
        break;
      }
    }

    return {
      today,
      last7Days,
      complianceRate,
      streakDays,
    };
  }

  exportRoomData(roomId: string): Record<string, unknown> {
    const room = this.ensureRoom(roomId);
    const segments = this.db
      .prepare('SELECT * FROM activity_segments WHERE room_id = ? ORDER BY started_at_ms DESC LIMIT 2000')
      .all(roomId);
    const breaks = this.db
      .prepare('SELECT * FROM break_records WHERE room_id = ? ORDER BY scheduled_at_ms DESC LIMIT 1000')
      .all(roomId);
    return {
      exportedAt: new Date().toISOString(),
      settings: room.settings,
      state: room.state,
      devices: room.devices,
      activitySegments: segments,
      breakRecords: breaks,
    };
  }
}
