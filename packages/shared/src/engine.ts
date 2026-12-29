import {
  BreakActionType,
  BreakType,
  EyeState,
  PeerInfo,
  UdpRelayPacket,
  UserSettings,
} from './types.js';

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
  workDurationSec: 20 * 60,
  shortBreakSec: 20,
  longBreakSec: 5 * 60,
  cyclesPerLongBreak: 3,
  autoResetIdleSec: 20,
  idleDetectSec: 45,
  autoStartRest: true,       // 行业高效零点击默认开启：提前 15s 预告 -> 到点自动开始 20s 远眺
  preBreakWarnSec: 15,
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

export function createInitialState(nowMs: number = Date.now()): EyeState {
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
    preBreakWarned: false,
    inGame: false,
    gameName: null,
    breakDeferredByGame: false,
    afterGame: false,
    peer: null,
    handoffNotice: null,
    phaseChangedAtMs: 0,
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
  return start < end ? current >= start && current < end : current >= start || current < end;
}

export function computeEffectiveActiveMs(state: EyeState, nowMs: number): number {
  if (state.phase === 'ACTIVE' && state.activeSegmentStartMs !== null) {
    return state.accumulatedActiveMs + Math.max(0, nowMs - state.activeSegmentStartMs);
  }
  return state.accumulatedActiveMs;
}

export interface CountdownView {
  remainingMs: number;
  totalMs: number;
  elapsedMs: number;
  progress: number;
}

export function computeCountdown(
  state: EyeState,
  settings: UserSettings,
  nowMs: number,
): CountdownView {
  const workTotalMs = Math.max(1000, settings.workDurationSec * 1000);

  if (state.phase === 'RESTING' && state.restEndsAtMs !== null) {
    const totalMs = Math.max(1000, getBreakDurationMs(state.currentBreakType, settings));
    const remainingMs = Math.max(0, state.restEndsAtMs - nowMs);
    const elapsedMs = Math.max(0, totalMs - remainingMs);
    return { remainingMs, totalMs, elapsedMs, progress: Math.min(1, elapsedMs / totalMs) };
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
    return { remainingMs: 0, totalMs: workTotalMs, elapsedMs: workTotalMs, progress: 1 };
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

  const elapsedMs = state.accumulatedActiveMs;
  return {
    remainingMs: Math.max(0, workTotalMs - elapsedMs),
    totalMs: workTotalMs,
    elapsedMs: Math.min(workTotalMs, elapsedMs),
    progress: Math.min(1, elapsedMs / workTotalMs),
  };
}

export interface EngineEffects {
  preBreakWarning?: boolean;
  breakDue?: boolean;
  restStarted?: boolean;
  restCompleted?: boolean;
  afterGame?: boolean;
}

export interface EngineResult {
  state: EyeState;
  effects: EngineEffects;
  changed: boolean;
}

function isPeerFreshlyActive(peer: PeerInfo | null, nowMs: number): boolean {
  return Boolean(peer && peer.active && nowMs - peer.lastSeenMs < 75_000);
}

/**
 * 本机变为活跃（Windows 检测到键鼠活动 / Android 亮屏解锁）
 */
export function onLocalActive(
  prev: EyeState,
  settings: UserSettings,
  nowMs: number,
): EngineResult {
  if (prev.phase === 'PAUSED' || prev.phase === 'RESTING' || prev.phase === 'BREAK_DUE' || prev.phase === 'SNOOZED') {
    return { state: prev, effects: {}, changed: false };
  }

  const workMs = settings.workDurationSec * 1000;
  const resetMs = settings.autoResetIdleSec * 1000;
  const longResetMs = settings.longBreakSec * 1000;

  if (prev.phase === 'ACTIVE') {
    return { state: prev, effects: {}, changed: false };
  }

  // 从 IDLE 恢复：检查本机空闲间隙以及局域网对端设备的接力进度
  let baseElapsedMs = 0;
  let handoffNotice: string | null = null;
  let cycleCount = prev.cycleCount;

  const localGapMs = prev.lastActiveAtMs !== null ? Math.max(0, nowMs - prev.lastActiveAtMs) : Infinity;
  if (localGapMs < resetMs && prev.accumulatedActiveMs > 0) {
    baseElapsedMs = prev.accumulatedActiveMs;
    handoffNotice = prev.handoffNotice;
  } else if (localGapMs >= longResetMs) {
    cycleCount = 0;
  }

  // 检查局域网对端是否在自然休息阈值内活跃过（无感接力！）
  if (prev.peer && prev.peer.elapsedMs > baseElapsedMs) {
    const peerGapMs = prev.peer.active ? 0 : Math.max(0, nowMs - prev.peer.lastActiveMs);
    if (peerGapMs < resetMs && nowMs - prev.peer.lastSeenMs < 90_000) {
      baseElapsedMs = Math.min(workMs - 5000, prev.peer.elapsedMs);
      const gapSec = Math.round(peerGapMs / 1000);
      handoffNotice =
        gapSec > 0
          ? `已从 ${prev.peer.deviceName} 无缝接力（间隔 ${gapSec} 秒）`
          : `正在与 ${prev.peer.deviceName} 协同护眼`;
    }
  }

  const remainingMs = Math.max(5000, workMs - baseElapsedMs);
  const next: EyeState = {
    ...prev,
    phase: 'ACTIVE',
    accumulatedActiveMs: baseElapsedMs,
    activeSegmentStartMs: nowMs,
    nextBreakAtMs: nowMs + remainingMs,
    currentBreakType: getNextBreakType(cycleCount, settings),
    cycleCount,
    preBreakWarned: remainingMs <= settings.preBreakWarnSec * 1000,
    handoffNotice,
    afterGame: false,
    updatedAtMs: nowMs,
  };

  return { state: next, effects: {}, changed: true };
}

/**
 * 本机进入空闲（Windows 无键鼠/锁屏 / Android 息屏）
 */
export function onLocalIdle(
  prev: EyeState,
  lastInputAtMs: number,
  nowMs: number,
): EngineResult {
  if (prev.phase !== 'ACTIVE') {
    return { state: prev, effects: {}, changed: false };
  }
  const effectiveIdleAt = Math.min(nowMs, lastInputAtMs);
  const added =
    prev.activeSegmentStartMs !== null ? Math.max(0, effectiveIdleAt - prev.activeSegmentStartMs) : 0;
  const next: EyeState = {
    ...prev,
    phase: 'IDLE',
    accumulatedActiveMs: prev.accumulatedActiveMs + added,
    activeSegmentStartMs: null,
    lastActiveAtMs: effectiveIdleAt,
    nextBreakAtMs: null,
    updatedAtMs: nowMs,
  };
  return { state: next, effects: {}, changed: true };
}

/**
 * 收到局域网对端设备的 UDP 广播包（零配置无感接力）
 */
export function onPeerPacket(
  prev: EyeState,
  settings: UserSettings,
  packet: UdpRelayPacket,
  localActive: boolean,
  nowMs: number,
): EngineResult {
  const peer: PeerInfo = {
    deviceId: packet.deviceId,
    deviceName: packet.deviceName,
    platform: packet.platform,
    active: packet.active,
    inGame: packet.inGame,
    gameName: packet.gameName,
    lastSeenMs: nowMs,
    lastActiveMs: packet.active ? nowMs : prev.peer?.lastActiveMs ?? nowMs,
    elapsedMs: Math.max(0, packet.elapsedMs),
  };

  let state: EyeState = {
    ...prev,
    peer,
    updatedAtMs: nowMs,
  };

  const clocksClose = Math.abs(packet.ts - nowMs) < 120_000;
  const remotePhaseTs =
    clocksClose && typeof packet.phaseChangedAtMs === 'number' ? packet.phaseChangedAtMs : 0;
  const localPhaseTs = prev.phaseChangedAtMs || 0;
  const remoteHasNewerPhase = remotePhaseTs > localPhaseTs + 1500;
  const syncedCycle =
    typeof packet.cycleCount === 'number' && packet.cycleCount >= 0
      ? packet.cycleCount
      : state.cycleCount;

  // 对端主动执行休息/推迟/暂停/恢复 -> 本机立刻同步！
  if (packet.type === 'action' && packet.action) {
    // 防止正在休息且长短休类型一致时重复收到 start_rest 导致倒计时被重置
    if (
      packet.action === 'start_rest' &&
      prev.phase === 'RESTING' &&
      (!packet.breakType || packet.breakType === prev.currentBreakType)
    ) {
      return { state, effects: {}, changed: false };
    }

    if (packet.action === 'start_rest') {
      const breakType = packet.breakType ?? getNextBreakType(syncedCycle, settings);
      const durMs =
        typeof packet.restRemainingMs === 'number' && packet.restRemainingMs > 2_000
          ? packet.restRemainingMs
          : getBreakDurationMs(breakType, settings);
      const restState: EyeState = {
        ...state,
        phase: 'RESTING',
        cycleCount: syncedCycle,
        currentBreakType: breakType,
        accumulatedActiveMs: 0,
        activeSegmentStartMs: null,
        nextBreakAtMs: null,
        snoozeUntilMs: null,
        restEndsAtMs: nowMs + durMs,
        preBreakWarned: false,
        breakDeferredByGame: false,
        afterGame: false,
        handoffNotice: `已与 ${packet.deviceName} 同步远眺`,
        phaseChangedAtMs: Math.max(nowMs, remotePhaseTs),
      };
      return {
        state: restState,
        effects: localActive ? { restStarted: true } : {},
        changed: true,
      };
    }

    const actRes = applyBreakAction(state, settings, packet.action, localActive, nowMs, packet.snoozeSec);
    const mergedState: EyeState = {
      ...actRes.state,
      peer,
      cycleCount:
        typeof packet.cycleCount === 'number' ? packet.cycleCount : actRes.state.cycleCount,
      currentBreakType: getNextBreakType(
        typeof packet.cycleCount === 'number' ? packet.cycleCount : actRes.state.cycleCount,
        settings,
      ),
      phaseChangedAtMs: Math.max(actRes.state.phaseChangedAtMs, remotePhaseTs),
    };
    // 若本机处于空闲态（比如用户正在用另一台设备），静默同步状态但不弹出本地打扰提示
    const quietEffects = localActive ? actRes.effects : {};
    return {
      state: mergedState,
      effects: quietEffects,
      changed: true,
    };
  }

  // 权威阶段时间戳兜底：即使 action UDP 丢包，下一次 4 秒心跳也会强制对齐两端阶段（杜绝手机休完 20s 电脑还在休 5m！）
  if (remoteHasNewerPhase) {
    const workMs = settings.workDurationSec * 1000;

    if (
      (packet.phase === 'ACTIVE' || packet.phase === 'IDLE') &&
      (prev.phase === 'RESTING' || prev.phase === 'BREAK_DUE' || prev.phase === 'SNOOZED')
    ) {
      const clamped = Math.min(workMs - 2000, Math.max(0, packet.elapsedMs));
      const nextState: EyeState = {
        ...state,
        phase: localActive ? 'ACTIVE' : 'IDLE',
        cycleCount: syncedCycle,
        currentBreakType: getNextBreakType(syncedCycle, settings),
        accumulatedActiveMs: clamped,
        activeSegmentStartMs: localActive ? nowMs : null,
        lastActiveAtMs: nowMs,
        nextBreakAtMs: localActive ? nowMs + Math.max(2000, workMs - clamped) : null,
        restEndsAtMs: null,
        snoozeUntilMs: null,
        preBreakWarned: false,
        breakDeferredByGame: false,
        afterGame: false,
        handoffNotice: `已与 ${packet.deviceName} 同步结束休息`,
        phaseChangedAtMs: remotePhaseTs,
      };
      return {
        state: nextState,
        effects: prev.phase === 'RESTING' && localActive ? { restCompleted: true } : {},
        changed: true,
      };
    }

    if (packet.phase === 'PAUSED' && prev.phase !== 'PAUSED') {
      return {
        state: {
          ...state,
          phase: 'PAUSED',
          cycleCount: syncedCycle,
          currentBreakType: getNextBreakType(syncedCycle, settings),
          activeSegmentStartMs: null,
          nextBreakAtMs: null,
          restEndsAtMs: null,
          snoozeUntilMs: null,
          preBreakWarned: false,
          handoffNotice: `已与 ${packet.deviceName} 同步暂停`,
          phaseChangedAtMs: remotePhaseTs,
        },
        effects: {},
        changed: true,
      };
    }

    if (
      (packet.phase === 'ACTIVE' || packet.phase === 'IDLE') &&
      (prev.phase === 'ACTIVE' || prev.phase === 'IDLE') &&
      packet.elapsedMs < 20_000 &&
      computeEffectiveActiveMs(prev, nowMs) > 60_000
    ) {
      const clamped = Math.max(0, packet.elapsedMs);
      return {
        state: {
          ...state,
          cycleCount: syncedCycle,
          currentBreakType: getNextBreakType(syncedCycle, settings),
          accumulatedActiveMs: clamped,
          activeSegmentStartMs: state.phase === 'ACTIVE' ? nowMs : null,
          lastActiveAtMs: nowMs,
          nextBreakAtMs: state.phase === 'ACTIVE' ? nowMs + Math.max(2000, workMs - clamped) : null,
          preBreakWarned: false,
          handoffNotice: `已与 ${packet.deviceName} 同步新一轮计时`,
          phaseChangedAtMs: remotePhaseTs,
        },
        effects: {},
        changed: true,
      };
    }
  }

  // 对端正在休息中（即使 action 丢包或长短休时长不一致，心跳包也立刻对齐为同一轮休息！）
  if (
    packet.phase === 'RESTING' &&
    prev.phase !== 'PAUSED' &&
    typeof packet.restRemainingMs === 'number' &&
    packet.restRemainingMs > 2_000 &&
    (prev.phase !== 'RESTING' ||
      (remoteHasNewerPhase &&
        ((packet.breakType && packet.breakType !== prev.currentBreakType) ||
          (prev.restEndsAtMs !== null && Math.abs(prev.restEndsAtMs - nowMs - packet.restRemainingMs) > 10_000))))
  ) {
    const breakType = packet.breakType ?? getNextBreakType(syncedCycle, settings);
    const restState: EyeState = {
      ...state,
      phase: 'RESTING',
      cycleCount: syncedCycle,
      currentBreakType: breakType,
      accumulatedActiveMs: 0,
      activeSegmentStartMs: null,
      nextBreakAtMs: null,
      snoozeUntilMs: null,
      restEndsAtMs: nowMs + packet.restRemainingMs,
      preBreakWarned: false,
      handoffNotice: `已与 ${packet.deviceName} 同步远眺`,
      phaseChangedAtMs: Math.max(localPhaseTs, remotePhaseTs || nowMs),
    };
    return {
      state: restState,
      effects: prev.phase !== 'RESTING' && localActive ? { restStarted: true } : {},
      changed: true,
    };
  }

  // 对端已推迟（通过心跳兜底同步）
  if (
    packet.phase === 'SNOOZED' &&
    prev.phase !== 'SNOOZED' &&
    prev.phase !== 'PAUSED' &&
    typeof packet.snoozeRemainingMs === 'number' &&
    packet.snoozeRemainingMs > 5_000
  ) {
    return {
      state: {
        ...state,
        phase: 'SNOOZED',
        cycleCount: syncedCycle,
        currentBreakType: getNextBreakType(syncedCycle, settings),
        activeSegmentStartMs: null,
        restEndsAtMs: null,
        snoozeUntilMs: nowMs + packet.snoozeRemainingMs,
        nextBreakAtMs: nowMs + packet.snoozeRemainingMs,
        preBreakWarned: false,
        handoffNotice: `已与 ${packet.deviceName} 同步推迟`,
        phaseChangedAtMs: Math.max(localPhaseTs, remotePhaseTs || nowMs),
      },
      effects: {},
      changed: true,
    };
  }

  // 对端处于游戏中（如 PC 在打游戏），避免手机端无谓响铃
  if (packet.inGame && !localActive) {
    state.handoffNotice = `${packet.deviceName} 正在游戏中`;
    return { state, effects: {}, changed: true };
  }

  // 同步轮次（避免一端短休 20s、另一端长休 5m）
  if (
    typeof packet.cycleCount === 'number' &&
    packet.cycleCount !== state.cycleCount &&
    (remotePhaseTs >= localPhaseTs || packet.cycleCount > state.cycleCount)
  ) {
    state = {
      ...state,
      cycleCount: packet.cycleCount,
      currentBreakType: getNextBreakType(packet.cycleCount, settings),
    };
  }

  // 2 秒精准收敛：无论本机是 ACTIVE 还是 IDLE，只要对端进度领先 >= 2 秒就立即对齐（不双倍计时，也绝不错峰打架）
  if ((state.phase === 'ACTIVE' || state.phase === 'IDLE') && packet.elapsedMs > 0) {
    const localElapsed = computeEffectiveActiveMs(state, nowMs);
    if (packet.elapsedMs > localElapsed + 2_000) {
      const workMs = settings.workDurationSec * 1000;
      const clamped = Math.min(workMs - 2000, packet.elapsedMs);
      state = {
        ...state,
        accumulatedActiveMs: clamped,
        activeSegmentStartMs: state.phase === 'ACTIVE' ? nowMs : null,
        lastActiveAtMs: nowMs,
        nextBreakAtMs: state.phase === 'ACTIVE' ? nowMs + Math.max(2000, workMs - clamped) : null,
        preBreakWarned:
          settings.preBreakWarnSec > 0 && workMs - clamped <= settings.preBreakWarnSec * 1000
            ? state.preBreakWarned
            : false,
        handoffNotice: `已与 ${packet.deviceName} 同步计时`,
      };
    }
  }

  return { state, effects: {}, changed: true };
}

/**
 * 桌面游戏防打扰状态切换（对局中绝不弹窗，一局结束后立刻补弹）
 */
export function onGameStateChange(
  prev: EyeState,
  settings: UserSettings,
  inGame: boolean,
  gameName: string | null,
  nowMs: number,
): EngineResult {
  const nextName = inGame ? gameName || '全屏游戏' : null;
  if (prev.inGame === inGame && prev.gameName === nextName) {
    return { state: prev, effects: {}, changed: false };
  }

  const next: EyeState = {
    ...prev,
    inGame,
    gameName: nextName,
    updatedAtMs: nowMs,
  };

  if (inGame) {
    if (prev.phase === 'BREAK_DUE') {
      next.breakDeferredByGame = true;
    }
    return { state: next, effects: {}, changed: true };
  }

  // 刚结束一局游戏！若有暂缓的休息提醒，立即触发！
  if (prev.breakDeferredByGame || prev.phase === 'BREAK_DUE') {
    next.breakDeferredByGame = false;
    next.afterGame = true;
    next.phaseChangedAtMs = nowMs;
    if (settings.autoStartRest) {
      const durMs = getBreakDurationMs(next.currentBreakType, settings);
      next.phase = 'RESTING';
      next.restEndsAtMs = nowMs + durMs;
      next.nextBreakAtMs = null;
      next.activeSegmentStartMs = null;
      return { state: next, effects: { restStarted: true, afterGame: true }, changed: true };
    }
    next.phase = 'BREAK_DUE';
    return { state: next, effects: { breakDue: true, afterGame: true }, changed: true };
  }

  next.breakDeferredByGame = false;
  return { state: next, effects: {}, changed: true };
}

/**
 * 用户/对端动作：立即远眺 / 完成休息 / 推迟 / 跳过 / 暂停 / 恢复 / 重置
 */
export function applyBreakAction(
  prev: EyeState,
  settings: UserSettings,
  action: BreakActionType,
  localActive: boolean,
  nowMs: number,
  snoozeSec?: number,
): EngineResult {
  const workMs = settings.workDurationSec * 1000;
  const next: EyeState = {
    ...prev,
    breakDeferredByGame: false,
    phaseChangedAtMs: nowMs,
    updatedAtMs: nowMs,
  };

  switch (action) {
    case 'start_rest': {
      const breakType =
        prev.phase === 'BREAK_DUE'
          ? prev.currentBreakType
          : getNextBreakType(prev.cycleCount, settings);
      const durMs = getBreakDurationMs(breakType, settings);
      next.phase = 'RESTING';
      next.currentBreakType = breakType;
      next.restEndsAtMs = nowMs + durMs;
      next.nextBreakAtMs = null;
      next.snoozeUntilMs = null;
      next.activeSegmentStartMs = null;
      next.preBreakWarned = false;
      return { state: next, effects: { restStarted: true }, changed: true };
    }

    case 'complete_rest': {
      const nextCycle = prev.currentBreakType === 'long' ? 0 : prev.cycleCount + 1;
      next.cycleCount = nextCycle;
      next.currentBreakType = getNextBreakType(nextCycle, settings);
      next.accumulatedActiveMs = 0;
      next.restEndsAtMs = null;
      next.snoozeUntilMs = null;
      next.preBreakWarned = false;
      next.afterGame = false;
      next.handoffNotice = null;
      if (localActive) {
        next.phase = 'ACTIVE';
        next.activeSegmentStartMs = nowMs;
        next.nextBreakAtMs = nowMs + workMs;
      } else {
        next.phase = 'IDLE';
        next.activeSegmentStartMs = null;
        next.nextBreakAtMs = null;
        next.lastActiveAtMs = nowMs;
      }
      return { state: next, effects: { restCompleted: true }, changed: true };
    }

    case 'snooze': {
      const sec = Math.max(30, Math.min(1800, snoozeSec ?? 300));
      next.phase = 'SNOOZED';
      next.snoozeUntilMs = nowMs + sec * 1000;
      next.nextBreakAtMs = next.snoozeUntilMs;
      next.restEndsAtMs = null;
      next.preBreakWarned = false;
      next.afterGame = false;
      return { state: next, effects: {}, changed: true };
    }

    case 'skip':
    case 'reset': {
      next.accumulatedActiveMs = 0;
      if (action === 'reset') next.cycleCount = 0;
      next.currentBreakType = getNextBreakType(next.cycleCount, settings);
      next.restEndsAtMs = null;
      next.snoozeUntilMs = null;
      next.preBreakWarned = false;
      next.afterGame = false;
      next.handoffNotice = null;
      if (localActive) {
        next.phase = 'ACTIVE';
        next.activeSegmentStartMs = nowMs;
        next.nextBreakAtMs = nowMs + workMs;
      } else {
        next.phase = 'IDLE';
        next.activeSegmentStartMs = null;
        next.nextBreakAtMs = null;
      }
      return { state: next, effects: {}, changed: true };
    }

    case 'pause': {
      if (prev.phase === 'ACTIVE' && prev.activeSegmentStartMs !== null) {
        next.accumulatedActiveMs =
          prev.accumulatedActiveMs + Math.max(0, nowMs - prev.activeSegmentStartMs);
      }
      next.phase = 'PAUSED';
      next.activeSegmentStartMs = null;
      next.nextBreakAtMs = null;
      next.restEndsAtMs = null;
      next.snoozeUntilMs = null;
      next.preBreakWarned = false;
      return { state: next, effects: {}, changed: true };
    }

    case 'resume': {
      if (localActive) {
        next.phase = 'ACTIVE';
        next.activeSegmentStartMs = nowMs;
        const remainMs = Math.max(5000, workMs - prev.accumulatedActiveMs);
        next.nextBreakAtMs = nowMs + remainMs;
      } else {
        next.phase = 'IDLE';
        next.activeSegmentStartMs = null;
        next.nextBreakAtMs = null;
      }
      return { state: next, effects: {}, changed: true };
    }
  }
}

/**
 * 1 秒滴答推进：
 * - 提前 15 秒轻预告（preBreakWarning）
 * - 到点若在游戏中静默暂缓；若开启零点击模式则自动进入 20 秒远眺倒计时！
 * - 远眺结束自动完成并播放轻音/震动！
 */
export function tickEyeState(
  prev: EyeState,
  settings: UserSettings,
  localActive: boolean,
  nowMs: number,
): EngineResult {
  let state = prev;
  const effects: EngineEffects = {};
  let changed = false;

  // 清理超过 90 秒未活跃的过期对端显示
  if (state.peer && !isPeerFreshlyActive(state.peer, nowMs) && nowMs - state.peer.lastSeenMs > 180_000) {
    state = { ...state, peer: null, handoffNotice: null };
    changed = true;
  }

  // 1. 提前 N 秒轻预告（不在游戏中、不在免打扰时段）
  if (
    state.phase === 'ACTIVE' &&
    state.nextBreakAtMs !== null &&
    settings.preBreakWarnSec > 0 &&
    !state.preBreakWarned &&
    !state.inGame &&
    !isWithinDndWindow(settings, nowMs)
  ) {
    const remainMs = state.nextBreakAtMs - nowMs;
    if (remainMs > 0 && remainMs <= settings.preBreakWarnSec * 1000) {
      state = { ...state, preBreakWarned: true, updatedAtMs: nowMs };
      effects.preBreakWarning = true;
      changed = true;
    }
  }

  // 2. ACTIVE 或 SNOOZED 到达休息时间
  const hitWorkLimit =
    state.phase === 'ACTIVE' && state.nextBreakAtMs !== null && nowMs >= state.nextBreakAtMs;
  const hitSnoozeLimit =
    state.phase === 'SNOOZED' && state.snoozeUntilMs !== null && nowMs >= state.snoozeUntilMs;

  if (hitWorkLimit || hitSnoozeLimit) {
    if (isWithinDndWindow(settings, nowMs)) {
      state = {
        ...state,
        phase: 'ACTIVE',
        accumulatedActiveMs: 0,
        activeSegmentStartMs: nowMs,
        nextBreakAtMs: nowMs + settings.workDurationSec * 1000,
        snoozeUntilMs: null,
        preBreakWarned: false,
        updatedAtMs: nowMs,
      };
      changed = true;
    } else if (state.inGame) {
      // 正在打游戏：绝不弹窗，静默暂缓到本局结束
      state = {
        ...state,
        phase: 'BREAK_DUE',
        accumulatedActiveMs: computeEffectiveActiveMs(state, nowMs),
        activeSegmentStartMs: null,
        snoozeUntilMs: null,
        currentBreakType: getNextBreakType(state.cycleCount, settings),
        breakDeferredByGame: true,
        updatedAtMs: nowMs,
      };
      changed = true;
    } else if (settings.autoStartRest) {
      // 零点击黄金闭环：到点直接自动进入 20 秒远眺倒计时！
      const breakType = getNextBreakType(state.cycleCount, settings);
      const durMs = getBreakDurationMs(breakType, settings);
      state = {
        ...state,
        phase: 'RESTING',
        accumulatedActiveMs: computeEffectiveActiveMs(state, nowMs),
        activeSegmentStartMs: null,
        nextBreakAtMs: null,
        snoozeUntilMs: null,
        currentBreakType: breakType,
        restEndsAtMs: nowMs + durMs,
        preBreakWarned: false,
        afterGame: false,
        phaseChangedAtMs: nowMs,
        updatedAtMs: nowMs,
      };
      effects.restStarted = true;
      changed = true;
    } else {
      // 手动确认模式：弹出提醒卡片等用户点击「开始远眺」
      state = {
        ...state,
        phase: 'BREAK_DUE',
        accumulatedActiveMs: computeEffectiveActiveMs(state, nowMs),
        activeSegmentStartMs: null,
        snoozeUntilMs: null,
        currentBreakType: getNextBreakType(state.cycleCount, settings),
        preBreakWarned: false,
        afterGame: false,
        phaseChangedAtMs: nowMs,
        updatedAtMs: nowMs,
      };
      effects.breakDue = true;
      changed = true;
    }
  }

  // 3. 远眺倒计时结束 -> 自动结束休息，开始新一轮！
  if (state.phase === 'RESTING' && state.restEndsAtMs !== null && nowMs >= state.restEndsAtMs) {
    const done = applyBreakAction(state, settings, 'complete_rest', localActive, nowMs);
    state = done.state;
    effects.restCompleted = true;
    changed = true;
  }

  return { state, effects, changed };
}
