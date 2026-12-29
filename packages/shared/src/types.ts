export type PlatformType = 'windows' | 'android' | 'macos' | 'linux' | 'ios' | 'web';

export type EyePhase =
  | 'IDLE'
  | 'ACTIVE'
  | 'BREAK_DUE'
  | 'RESTING'
  | 'SNOOZED'
  | 'PAUSED';

export type ReminderMode = 'gentle' | 'strict';
export type BreakType = 'short' | 'long';

export type BreakActionType =
  | 'start_rest'
  | 'complete_rest'
  | 'snooze'
  | 'skip'
  | 'pause'
  | 'resume'
  | 'reset';

export interface UserSettings {
  workDurationSec: number;       // 默认 1200 (20 分钟)
  shortBreakSec: number;         // 默认 20 (20 秒)
  longBreakSec: number;          // 默认 300 (5 分钟)
  cyclesPerLongBreak: number;    // 默认 3 轮短休后 1 次长休
  autoResetIdleSec: number;      // 默认 20 秒：空闲 >= 该值视为完成自然休息
  idleDetectSec: number;         // 默认 45 秒：Windows 无键鼠判定空闲
  autoStartRest: boolean;        // 默认 true：到点自动进入远眺倒计时（0 点击模式）
  preBreakWarnSec: number;       // 默认 15 秒：休息前 15 秒轻预告（0 为关闭）
  reminderMode: ReminderMode;    // gentle | strict
  soundEnabled: boolean;
  dndEnabled: boolean;
  dndStart: string;              // HH:mm
  dndEnd: string;                // HH:mm
  gameModeAutoDetect: boolean;   // Windows 自动检测全屏与游戏进程
  gameResumeDelaySec: number;    // 退出游戏后延迟几秒弹出（防误按 Alt+Tab）
  gameProcesses: string[];       // 自定义游戏进程名单
  updatedAtMs: number;
}

export interface PeerInfo {
  deviceId: string;
  deviceName: string;
  platform: PlatformType;
  active: boolean;
  inGame: boolean;
  gameName: string | null;
  lastSeenMs: number;
  lastActiveMs: number;
  elapsedMs: number;
}

export interface EyeState {
  phase: EyePhase;
  accumulatedActiveMs: number;
  activeSegmentStartMs: number | null;
  lastActiveAtMs: number | null;
  nextBreakAtMs: number | null;
  restEndsAtMs: number | null;
  snoozeUntilMs: number | null;
  currentBreakType: BreakType;
  cycleCount: number;
  preBreakWarned: boolean;
  inGame: boolean;
  gameName: string | null;
  breakDeferredByGame: boolean;
  afterGame: boolean;
  peer: PeerInfo | null;
  handoffNotice: string | null;
  phaseChangedAtMs: number;
  updatedAtMs: number;
}

export const UDP_RELAY_PORT = 3848;

export interface UdpRelayPacket {
  v: 2;
  type: 'beacon' | 'idle' | 'action' | 'settings';
  deviceId: string;
  deviceName: string;
  platform: PlatformType;
  active: boolean;
  phase: EyePhase;
  elapsedMs: number;
  cycleCount?: number;
  breakType?: BreakType;
  phaseChangedAtMs?: number;
  restRemainingMs?: number;
  snoozeRemainingMs?: number;
  inGame: boolean;
  gameName: string | null;
  action?: BreakActionType;
  snoozeSec?: number;
  settings?: Partial<UserSettings>;
  ts: number;
}
