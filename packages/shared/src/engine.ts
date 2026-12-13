import {
  ActivitySegment,
  BreakActionType,
  BreakRecord,
  BreakType,
  DevicePresence,
  EyeStateSnapshot,
  PlatformType,
  UserSettings,
} from './types.js';

export const DEFAULT_LEASE_MS = 90_000; // 活跃设备租约 90s（客户端每 30-45s 续期）

export const DEFAULT_GAME_PROCESSES: string[] = [
  'League of Legends',
  'VALORANT-Win64-Shipping',
  'cs2',
  'dota2',
  'GenshinImpact',
  'StarRail',
  'ZenlessZoneZero',
  'Client-Win64-Shipping',
  'TslGame',
  'r5apex',
  'Overwatch',
  'NarakaBladepoint',
  'DeltaForceClient-Win64-Shipping',
  'b1-Win64-Shipping',
  'eldenring',
  'Cyberpunk2077',
  'GTA5',
  'Minecraft.Windows',
  'Wow',
  'ffxiv_dx11',
  'MonsterHunterWilds',
  'Palworld-Win64-Shipping',
];

export const DEFAULT_SETTINGS: UserSettings = {
  workDurationSec: 20 * 60,     // 20 分钟
  shortBreakSec: 20,            // 20 秒
  longBreakSec: 5 * 60,         // 5 分钟
  cyclesPerLongBreak: 3,
  autoResetIdleSec: 20,
  idleDetectSec: 45,
  reminderMode: 'gentle',
  soundEnabled: true,
  dndEnabled: false,
  dndStart: '23:00',
  dndEnd: '07:30',
  gameModeAutoDetect: true,
  gameResumeDelaySec: 3,
  gameProcesses: [...DEFAULT_GAME_PROCESSES],
  updatedAtMs: 0,
};

export function createInitialState(nowMs: number = Date.now()): EyeStateSnapshot {
  return {
    phase: 'IDLE',
    accumulatedActiveMs: 0,
    activeSegmentStartMs: null,
    lastActiveAtMs: null,
    nextBreakAtMs: null,
    restEndsAtMs: null,
    snoozeUntilMs: null,
    currentBreakType: 'short',
    cycleCount: 0,
    primaryDeviceId: null,
    primaryDeviceName: null,
    primaryDevicePlatform: null,
    lastHandoff: null,
    activeDeviceIds: [],
    inGame: false,
    gameName: null,
    breakDeferredByGame: false,
    version: 1,
    updatedAtMs: nowMs,
  };
}

export function getNextBreakType(cycleCount: number, settings: UserSettings): BreakType {
  if (settings.cyclesPerLongBreak > 0 && (cycleCount + 1) % settings.cyclesPerLongBreak === 0) {
    return 'long';
  }
  return 'short';
}

export function getBreakDurationMs(breakType: BreakType, settings: UserSettings): number {
  return (breakType === 'long' ? settings.longBreakSec : settings.shortBreakSec) * 1000;
}

export function isWithinDndWindow(settings: UserSettings, nowMs: number): boolean {
  if (!settings.dndEnabled) return false;
  const parseMin = (hhmm: string): number => {
    const [h, m] = hhmm.split(':').map((n) => Number(n) || 0);
    return h * 60 + m;
  };
  const d = new Date(nowMs);
  const current = d.getHours() * 60 + d.getMinutes();
  const start = parseMin(settings.dndStart);
  const end = parseMin(settings.dndEnd);
  if (start === end) return false;
  if (start < end) {
    return current >= start && current < end;
  }
  // 跨午夜，如 23:00 -> 07:30
  return current >= start || current < end;
}

export function computeEffectiveActiveMs(state: EyeStateSnapshot, nowMs: number): number {
  if (state.phase === 'ACTIVE' && state.activeSegmentStartMs !== null) {
    return state.accumulatedActiveMs + Math.max(0, nowMs - state.activeSegmentStartMs);
  }
  return state.accumulatedActiveMs;
}

export interface CountdownView {
  remainingMs: number;
  totalMs: number;
  elapsedMs: number;
  progress: number; // 0 ~ 1
}

export function computeCountdown(
  state: EyeStateSnapshot,
  settings: UserSettings,
  nowMs: number,
): CountdownView {
  const workTotalMs = Math.max(1000, settings.workDurationSec * 1000);

  if (state.phase === 'RESTING' && state.restEndsAtMs !== null) {
    const totalMs = Math.max(1000, getBreakDurationMs(state.currentBreakType, settings));
    const remainingMs = Math.max(0, state.restEndsAtMs - nowMs);
    const elapsedMs = Math.max(0, totalMs - remainingMs);
    return {
      remainingMs,
      totalMs,
      elapsedMs,
      progress: Math.min(1, elapsedMs / totalMs),
    };
  }

  if (state.phase === 'SNOOZED' && state.snoozeUntilMs !== null) {
    const remainingMs = Math.max(0, state.snoozeUntilMs - nowMs);
    const totalMs = Math.max(remainingMs, 5 * 60 * 1000);
    return {
      remainingMs,
      totalMs,
      elapsedMs: totalMs - remainingMs,
      progress: Math.min(1, (totalMs - remainingMs) / totalMs),
    };
  }

  if (state.phase === 'BREAK_DUE') {
    return {
      remainingMs: 0,
      totalMs: workTotalMs,
      elapsedMs: workTotalMs,
      progress: 1,
    };
  }

  if (state.phase === 'ACTIVE') {
    const elapsedMs = computeEffectiveActiveMs(state, nowMs);
    const remainingMs =
      state.nextBreakAtMs !== null
        ? Math.max(0, state.nextBreakAtMs - nowMs)
        : Math.max(0, workTotalMs - elapsedMs);
    return {
      remainingMs,
      totalMs: workTotalMs,
      elapsedMs: Math.min(workTotalMs, elapsedMs),
      progress: Math.min(1, elapsedMs / workTotalMs),
    };
  }

  // IDLE 或 PAUSED
  const elapsedMs = state.accumulatedActiveMs;
  const remainingMs = Math.max(0, workTotalMs - elapsedMs);
  return {
    remainingMs,
    totalMs: workTotalMs,
    elapsedMs: Math.min(workTotalMs, elapsedMs),
    progress: Math.min(1, elapsedMs / workTotalMs),
  };
}

export interface MergedInterval {
  startedAtMs: number;
  endedAtMs: number;
}

/**
 * 扫描线区间并集归并（Sweep-Line Interval Union Merge）
 * 确保多设备同时亮屏时不重复叠加用眼时长
 */
export function mergeActivityIntervals(
  segments: Pick<ActivitySegment, 'startedAtMs' | 'endedAtMs'>[],
): { intervals: MergedInterval[]; totalMs: number; longestMs: number } {
  const valid = segments
    .filter((s) => Number.isFinite(s.startedAtMs) && Number.isFinite(s.endedAtMs) && s.endedAtMs > s.startedAtMs)
    .map((s) => ({ startedAtMs: s.startedAtMs, endedAtMs: s.endedAtMs }))
    .sort((a, b) => a.startedAtMs - b.startedAtMs);

  if (valid.length === 0) {
    return { intervals: [], totalMs: 0, longestMs: 0 };
  }

  const merged: MergedInterval[] = [valid[0]];
  for (let i = 1; i < valid.length; i++) {
    const cur = valid[i];
    const last = merged[merged.length - 1];
    if (cur.startedAtMs <= last.endedAtMs) {
      if (cur.endedAtMs > last.endedAtMs) {
        last.endedAtMs = cur.endedAtMs;
      }
    } else {
      merged.push({ ...cur });
    }
  }

  let totalMs = 0;
  let longestMs = 0;
  for (const iv of merged) {
    const dur = iv.endedAtMs - iv.startedAtMs;
    totalMs += dur;
    if (dur > longestMs) longestMs = dur;
  }

  return { intervals: merged, totalMs, longestMs };
}

export interface TransitionResult {
  state: EyeStateSnapshot;
  devices: DevicePresence[];
  breakTriggered?: boolean;
  afterGame?: boolean;
  breakRecord?: Omit<BreakRecord, 'id'>;
  changed: boolean;
}

function getActiveDevices(devices: DevicePresence[]): DevicePresence[] {
  return devices.filter((d) => d.isActive);
}

/**
 * 设备上报活跃（或心跳续期）
 */
export function applyDeviceActive(
  prevState: EyeStateSnapshot,
  prevDevices: DevicePresence[],
  settings: UserSettings,
  input: {
    deviceId: string;
    deviceName?: string;
    platform?: PlatformType;
    nowMs: number;
    leaseMs?: number;
  },
): TransitionResult {
  const nowMs = input.nowMs;
  const leaseMs = input.leaseMs ?? DEFAULT_LEASE_MS;
  const devices = prevDevices.map((d) => ({ ...d }));

  let device = devices.find((d) => d.deviceId === input.deviceId);
  if (!device) {
    device = {
      deviceId: input.deviceId,
      deviceName: input.deviceName ?? '未知设备',
      platform: input.platform ?? 'web',
      isActive: true,
      connected: true,
      lastInputAtMs: nowMs,
      leaseExpiresAtMs: nowMs + leaseMs,
      lastSeenAtMs: nowMs,
    };
    devices.push(device);
  } else {
    device.isActive = true;
    device.connected = true;
    device.lastInputAtMs = nowMs;
    device.leaseExpiresAtMs = nowMs + leaseMs;
    device.lastSeenAtMs = nowMs;
    if (input.deviceName) device.deviceName = input.deviceName;
    if (input.platform) device.platform = input.platform;
  }

  const activeDeviceIds = getActiveDevices(devices).map((d) => d.deviceId);
  const state: EyeStateSnapshot = {
    ...prevState,
    activeDeviceIds,
    updatedAtMs: nowMs,
  };

  let breakRecord: Omit<BreakRecord, 'id'> | undefined;
  let changed = false;

  // 检测是否切换了主用设备（跨端接力提示）
  const switchedDevice =
    prevState.primaryDeviceId !== null &&
    prevState.primaryDeviceId !== device.deviceId;

  if (prevState.phase === 'PAUSED') {
    // 暂停状态下仅更新设备在线与活跃列表，不恢复计时
    state.primaryDeviceId = device.deviceId;
    state.primaryDeviceName = device.deviceName;
    state.primaryDevicePlatform = device.platform;
    if (
      prevState.primaryDeviceId !== state.primaryDeviceId ||
      prevState.activeDeviceIds.join(',') !== activeDeviceIds.join(',')
    ) {
      state.version += 1;
      changed = true;
    }
    return { state, devices, changed };
  }

  if (prevState.phase === 'RESTING' || prevState.phase === 'BREAK_DUE' || prevState.phase === 'SNOOZED') {
    // 更新主活跃设备，使提醒准确跟随当前活跃设备
    state.primaryDeviceId = device.deviceId;
    state.primaryDeviceName = device.deviceName;
    state.primaryDevicePlatform = device.platform;
    if (
      prevState.primaryDeviceId !== state.primaryDeviceId ||
      prevState.activeDeviceIds.join(',') !== activeDeviceIds.join(',')
    ) {
      state.version += 1;
      changed = true;
    }
    return { state, devices, changed };
  }

  const workDurationMs = settings.workDurationSec * 1000;

  if (prevState.phase === 'IDLE') {
    const gapMs =
      prevState.lastActiveAtMs !== null ? Math.max(0, nowMs - prevState.lastActiveAtMs) : Infinity;
    const autoResetMs = settings.autoResetIdleSec * 1000;
    const longResetMs = settings.longBreakSec * 1000;

    if (prevState.lastActiveAtMs !== null && gapMs < autoResetMs && prevState.accumulatedActiveMs > 0) {
      // 无缝接力！空闲间隔小于自然休息阈值，保留已累计用眼时长
      state.phase = 'ACTIVE';
      state.activeSegmentStartMs = nowMs;
      const remainingMs = Math.max(0, workDurationMs - prevState.accumulatedActiveMs);
      state.nextBreakAtMs = nowMs + remainingMs;
      if (switchedDevice && prevState.primaryDeviceId && prevState.primaryDeviceName && prevState.primaryDevicePlatform) {
        state.lastHandoff = {
          fromDeviceId: prevState.primaryDeviceId,
          fromDeviceName: prevState.primaryDeviceName,
          fromPlatform: prevState.primaryDevicePlatform,
          toDeviceId: device.deviceId,
          toDeviceName: device.deviceName,
          toPlatform: device.platform,
          gapSec: Math.round(gapMs / 1000),
          atMs: nowMs,
        };
      }
    } else {
      // 达到自然休息阈值或首次启动：自动重置本轮用眼计时
      if (prevState.lastActiveAtMs !== null && prevState.accumulatedActiveMs >= 60_000 && gapMs >= autoResetMs) {
        breakRecord = {
          deviceId: null,
          breakType: 'auto_rest',
          scheduledAtMs: prevState.lastActiveAtMs,
          completedAtMs: nowMs,
          durationSec: Math.min(3600, Math.round(gapMs / 1000)),
          status: 'auto_rested',
        };
      }
      state.phase = 'ACTIVE';
      state.accumulatedActiveMs = 0;
      state.activeSegmentStartMs = nowMs;
      state.nextBreakAtMs = nowMs + workDurationMs;
      state.lastHandoff = null;
      if (gapMs >= longResetMs) {
        state.cycleCount = 0;
      }
      state.currentBreakType = getNextBreakType(state.cycleCount, settings);
    }

    state.primaryDeviceId = device.deviceId;
    state.primaryDeviceName = device.deviceName;
    state.primaryDevicePlatform = device.platform;
    state.version += 1;
    changed = true;
    return { state, devices, breakRecord, changed };
  }

  // 当前已处于 ACTIVE：多设备同时活跃不双倍计时，但若换了新设备则更新主设备与接力徽章
  if (switchedDevice && prevState.primaryDeviceId && prevState.primaryDeviceName && prevState.primaryDevicePlatform) {
    state.lastHandoff = {
      fromDeviceId: prevState.primaryDeviceId,
      fromDeviceName: prevState.primaryDeviceName,
      fromPlatform: prevState.primaryDevicePlatform,
      toDeviceId: device.deviceId,
      toDeviceName: device.deviceName,
      toPlatform: device.platform,
      gapSec: 0,
      atMs: nowMs,
    };
    state.primaryDeviceId = device.deviceId;
    state.primaryDeviceName = device.deviceName;
    state.primaryDevicePlatform = device.platform;
    state.version += 1;
    changed = true;
  } else if (prevState.activeDeviceIds.join(',') !== activeDeviceIds.join(',')) {
    state.version += 1;
    changed = true;
  }

  return { state, devices, changed };
}

/**
 * 设备上报进入空闲（或锁屏/息屏/租约过期）
 */
export function applyDeviceIdle(
  prevState: EyeStateSnapshot,
  prevDevices: DevicePresence[],
  _settings: UserSettings,
  input: {
    deviceId: string;
    lastInputAtMs?: number;
    nowMs: number;
  },
): TransitionResult {
  const nowMs = input.nowMs;
  const devices = prevDevices.map((d) => ({ ...d }));
  const device = devices.find((d) => d.deviceId === input.deviceId);
  if (!device || !device.isActive) {
    return { state: prevState, devices, changed: false };
  }

  const effectiveIdleAt =
    input.lastInputAtMs !== undefined
      ? Math.min(nowMs, Math.max(device.lastInputAtMs - 120_000, input.lastInputAtMs))
      : nowMs;

  device.isActive = false;
  device.lastInputAtMs = effectiveIdleAt;
  device.leaseExpiresAtMs = 0;
  device.lastSeenAtMs = nowMs;

  const remainingActive = getActiveDevices(devices);
  const state: EyeStateSnapshot = {
    ...prevState,
    activeDeviceIds: remainingActive.map((d) => d.deviceId),
    updatedAtMs: nowMs,
  };

  if (remainingActive.length > 0) {
    // 仍有其他设备活跃，保持当前阶段，仅转移主设备归属
    if (state.primaryDeviceId === device.deviceId) {
      const nextPrimary = remainingActive.sort((a, b) => b.lastInputAtMs - a.lastInputAtMs)[0];
      state.primaryDeviceId = nextPrimary.deviceId;
      state.primaryDeviceName = nextPrimary.deviceName;
      state.primaryDevicePlatform = nextPrimary.platform;
    }
    state.version += 1;
    return { state, devices, changed: true };
  }

  // 所有设备均已空闲
  if (prevState.phase === 'ACTIVE') {
    const startMs = prevState.activeSegmentStartMs ?? effectiveIdleAt;
    const addedMs = Math.max(0, effectiveIdleAt - startMs);
    state.phase = 'IDLE';
    state.accumulatedActiveMs = prevState.accumulatedActiveMs + addedMs;
    state.activeSegmentStartMs = null;
    state.lastActiveAtMs = effectiveIdleAt;
    state.nextBreakAtMs = null;
  } else {
    state.lastActiveAtMs = state.lastActiveAtMs ?? effectiveIdleAt;
  }

  state.version += 1;
  return { state, devices, changed: true };
}

/**
 * 用户主动执行休息/推迟/跳过/暂停/恢复/重置操作
 */
export function applyBreakAction(
  prevState: EyeStateSnapshot,
  prevDevices: DevicePresence[],
  settings: UserSettings,
  input: {
    deviceId: string;
    action: BreakActionType;
    snoozeSec?: number;
    nowMs: number;
  },
): TransitionResult {
  const nowMs = input.nowMs;
  const devices = prevDevices.map((d) => ({ ...d }));
  const hasActiveDevice = devices.some((d) => d.isActive);
  const workDurationMs = settings.workDurationSec * 1000;

  const state: EyeStateSnapshot = {
    ...prevState,
    breakDeferredByGame: false,
    updatedAtMs: nowMs,
    version: prevState.version + 1,
  };

  let breakRecord: Omit<BreakRecord, 'id'> | undefined;

  switch (input.action) {
    case 'start_rest': {
      const breakType =
        prevState.phase === 'BREAK_DUE'
          ? prevState.currentBreakType
          : getNextBreakType(prevState.cycleCount, settings);
      const durationMs = getBreakDurationMs(breakType, settings);
      state.phase = 'RESTING';
      state.currentBreakType = breakType;
      state.restEndsAtMs = nowMs + durationMs;
      state.nextBreakAtMs = null;
      state.snoozeUntilMs = null;
      state.activeSegmentStartMs = null;
      return { state, devices, changed: true };
    }

    case 'complete_rest': {
      const breakType = prevState.currentBreakType;
      const durationSec = Math.round(getBreakDurationMs(breakType, settings) / 1000);
      breakRecord = {
        deviceId: input.deviceId,
        breakType,
        scheduledAtMs: prevState.nextBreakAtMs ?? nowMs,
        completedAtMs: nowMs,
        durationSec,
        status: 'completed',
      };
      const nextCycle = breakType === 'long' ? 0 : prevState.cycleCount + 1;
      state.cycleCount = nextCycle;
      state.currentBreakType = getNextBreakType(nextCycle, settings);
      state.accumulatedActiveMs = 0;
      state.restEndsAtMs = null;
      state.snoozeUntilMs = null;
      state.lastHandoff = null;
      if (hasActiveDevice) {
        state.phase = 'ACTIVE';
        state.activeSegmentStartMs = nowMs;
        state.nextBreakAtMs = nowMs + workDurationMs;
      } else {
        state.phase = 'IDLE';
        state.activeSegmentStartMs = null;
        state.nextBreakAtMs = null;
        state.lastActiveAtMs = nowMs;
      }
      return { state, devices, breakRecord, changed: true };
    }

    case 'snooze': {
      const snoozeSec = Math.max(30, Math.min(1800, input.snoozeSec ?? 300));
      breakRecord = {
        deviceId: input.deviceId,
        breakType: prevState.currentBreakType,
        scheduledAtMs: prevState.nextBreakAtMs ?? nowMs,
        completedAtMs: null,
        durationSec: 0,
        status: 'snoozed',
      };
      state.phase = 'SNOOZED';
      state.snoozeUntilMs = nowMs + snoozeSec * 1000;
      state.nextBreakAtMs = state.snoozeUntilMs;
      state.restEndsAtMs = null;
      return { state, devices, breakRecord, changed: true };
    }

    case 'skip': {
      breakRecord = {
        deviceId: input.deviceId,
        breakType: prevState.currentBreakType,
        scheduledAtMs: prevState.nextBreakAtMs ?? nowMs,
        completedAtMs: null,
        durationSec: 0,
        status: 'skipped',
      };
      state.accumulatedActiveMs = 0;
      state.restEndsAtMs = null;
      state.snoozeUntilMs = null;
      state.lastHandoff = null;
      if (hasActiveDevice) {
        state.phase = 'ACTIVE';
        state.activeSegmentStartMs = nowMs;
        state.nextBreakAtMs = nowMs + workDurationMs;
      } else {
        state.phase = 'IDLE';
        state.activeSegmentStartMs = null;
        state.nextBreakAtMs = null;
      }
      return { state, devices, breakRecord, changed: true };
    }

    case 'pause': {
      if (prevState.phase === 'ACTIVE' && prevState.activeSegmentStartMs !== null) {
        state.accumulatedActiveMs =
          prevState.accumulatedActiveMs + Math.max(0, nowMs - prevState.activeSegmentStartMs);
      }
      state.phase = 'PAUSED';
      state.activeSegmentStartMs = null;
      state.nextBreakAtMs = null;
      state.restEndsAtMs = null;
      state.snoozeUntilMs = null;
      return { state, devices, changed: true };
    }

    case 'resume': {
      if (hasActiveDevice) {
        state.phase = 'ACTIVE';
        state.activeSegmentStartMs = nowMs;
        const remainingMs = Math.max(1000, workDurationMs - prevState.accumulatedActiveMs);
        state.nextBreakAtMs = nowMs + remainingMs;
      } else {
        state.phase = 'IDLE';
        state.activeSegmentStartMs = null;
        state.nextBreakAtMs = null;
      }
      return { state, devices, changed: true };
    }

    case 'reset': {
      state.accumulatedActiveMs = 0;
      state.cycleCount = 0;
      state.currentBreakType = getNextBreakType(0, settings);
      state.restEndsAtMs = null;
      state.snoozeUntilMs = null;
      state.lastHandoff = null;
      if (hasActiveDevice) {
        state.phase = 'ACTIVE';
        state.activeSegmentStartMs = nowMs;
        state.nextBreakAtMs = nowMs + workDurationMs;
      } else {
        state.phase = 'IDLE';
        state.activeSegmentStartMs = null;
        state.nextBreakAtMs = null;
      }
      return { state, devices, changed: true };
    }
  }
}

/**
 * 游戏防打扰状态切换：
 * - 进入游戏：标记 inGame=true，不中断用眼累计，但暂缓所有弹窗提醒；
 * - 结束一局游戏（退出全屏/游戏进程/手动关闭）：若本局期间已经到达休息时间，立刻触发局后提醒！
 */
export function applyGameState(
  prevState: EyeStateSnapshot,
  prevDevices: DevicePresence[],
  _settings: UserSettings,
  input: {
    deviceId: string;
    inGame: boolean;
    gameName: string | null;
    nowMs: number;
  },
): TransitionResult {
  const devices = prevDevices.map((d) => ({ ...d }));
  const nextName = input.inGame ? input.gameName || '全屏游戏' : null;

  if (prevState.inGame === input.inGame && prevState.gameName === nextName) {
    return { state: prevState, devices, changed: false };
  }

  const state: EyeStateSnapshot = {
    ...prevState,
    inGame: input.inGame,
    gameName: nextName,
    updatedAtMs: input.nowMs,
    version: prevState.version + 1,
  };

  if (input.inGame) {
    if (prevState.phase === 'BREAK_DUE') {
      state.breakDeferredByGame = true;
    }
    return { state, devices, changed: true };
  }

  // 刚结束一局游戏！检查是否有暂缓的休息提醒
  if (prevState.breakDeferredByGame || prevState.phase === 'BREAK_DUE') {
    state.breakDeferredByGame = false;
    state.phase = 'BREAK_DUE';
    return {
      state,
      devices,
      breakTriggered: true,
      afterGame: true,
      changed: true,
    };
  }

  state.breakDeferredByGame = false;
  return { state, devices, changed: true };
}

/**
 * 服务端定时滴答推进：处理租约过期、到点触发休息、休息倒计时自动结束
 */
export function tickState(
  prevState: EyeStateSnapshot,
  prevDevices: DevicePresence[],
  settings: UserSettings,
  nowMs: number,
): TransitionResult {
  let state = prevState;
  let devices = prevDevices.map((d) => ({ ...d }));
  let changed = false;
  let breakTriggered = false;
  let breakRecord: Omit<BreakRecord, 'id'> | undefined;

  // 1. 检查租约超时设备（如 PC 断电/强杀进程）
  for (const d of devices) {
    if (d.isActive && d.leaseExpiresAtMs > 0 && nowMs >= d.leaseExpiresAtMs) {
      const idleRes = applyDeviceIdle(state, devices, settings, {
        deviceId: d.deviceId,
        lastInputAtMs: d.lastInputAtMs,
        nowMs,
      });
      state = idleRes.state;
      devices = idleRes.devices;
      if (idleRes.changed) changed = true;
    }
  }

  // 2. 处于 ACTIVE 且到达休息时间 -> BREAK_DUE（免打扰期间自动顺延）
  if (state.phase === 'ACTIVE' && state.nextBreakAtMs !== null && nowMs >= state.nextBreakAtMs) {
    if (isWithinDndWindow(settings, nowMs)) {
      state = {
        ...state,
        accumulatedActiveMs: 0,
        activeSegmentStartMs: nowMs,
        nextBreakAtMs: nowMs + settings.workDurationSec * 1000,
        version: state.version + 1,
        updatedAtMs: nowMs,
      };
      changed = true;
    } else {
      const effectiveMs = computeEffectiveActiveMs(state, nowMs);
      const deferNow = state.inGame;
      state = {
        ...state,
        phase: 'BREAK_DUE',
        accumulatedActiveMs: effectiveMs,
        activeSegmentStartMs: null,
        currentBreakType: getNextBreakType(state.cycleCount, settings),
        breakDeferredByGame: deferNow,
        version: state.version + 1,
        updatedAtMs: nowMs,
      };
      changed = true;
      breakTriggered = !deferNow;
    }
  }

  // 3. 处于 SNOOZED 且推迟到期 -> BREAK_DUE
  if (state.phase === 'SNOOZED' && state.snoozeUntilMs !== null && nowMs >= state.snoozeUntilMs) {
    const deferNow = state.inGame;
    state = {
      ...state,
      phase: 'BREAK_DUE',
      snoozeUntilMs: null,
      breakDeferredByGame: deferNow,
      version: state.version + 1,
      updatedAtMs: nowMs,
    };
    changed = true;
    breakTriggered = !deferNow;
  }

  // 4. 处于 RESTING 且休息倒计时完成 -> 自动进入下一轮
  if (state.phase === 'RESTING' && state.restEndsAtMs !== null && nowMs >= state.restEndsAtMs) {
    const completed = applyBreakAction(state, devices, settings, {
      deviceId: state.primaryDeviceId ?? 'system',
      action: 'complete_rest',
      nowMs,
    });
    state = completed.state;
    devices = completed.devices;
    breakRecord = completed.breakRecord;
    changed = true;
  }

  // 5. 处于 BREAK_DUE 但所有设备都已经自然空闲超过自然休息阈值 -> 视为自然休息完成
  if (
    state.phase === 'BREAK_DUE' &&
    state.activeDeviceIds.length === 0 &&
    state.lastActiveAtMs !== null &&
    nowMs - state.lastActiveAtMs >= settings.autoResetIdleSec * 1000
  ) {
    breakRecord = {
      deviceId: null,
      breakType: 'auto_rest',
      scheduledAtMs: state.nextBreakAtMs ?? state.lastActiveAtMs,
      completedAtMs: nowMs,
      durationSec: Math.round((nowMs - state.lastActiveAtMs) / 1000),
      status: 'auto_rested',
    };
    state = {
      ...state,
      phase: 'IDLE',
      accumulatedActiveMs: 0,
      activeSegmentStartMs: null,
      nextBreakAtMs: null,
      cycleCount: state.cycleCount + 1,
      currentBreakType: getNextBreakType(state.cycleCount + 1, settings),
      version: state.version + 1,
      updatedAtMs: nowMs,
    };
    changed = true;
  }

  return { state, devices, breakTriggered, breakRecord, changed };
}
