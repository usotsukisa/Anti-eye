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

export type BreakRecordStatus =
  | 'completed'
  | 'skipped'
  | 'snoozed'
  | 'auto_rested';

export interface UserSettings {
  workDurationSec: number;       // 默认 1200 (20 分钟)
  shortBreakSec: number;         // 默认 20 (20 秒)
  longBreakSec: number;          // 默认 300 (5 分钟)
  cyclesPerLongBreak: number;    // 默认 3 轮短休后 1 次长休
  autoResetIdleSec: number;      // 默认 20 秒：所有设备空闲 >= 该值则自动视为自然休息完成
  idleDetectSec: number;         // 默认 45 秒：桌面无键鼠输入多久判定设备空闲
  reminderMode: ReminderMode;    // gentle | strict
  soundEnabled: boolean;
  dndEnabled: boolean;
  dndStart: string;              // HH:mm
  dndEnd: string;                // HH:mm
  gameModeAutoDetect: boolean;   // 自动检测 Windows 全屏游戏与游戏进程
  gameResumeDelaySec: number;    // 离开游戏/全屏后延迟几秒弹出（防误按 Alt+Tab 误触发）
  gameProcesses: string[];       // 自定义游戏进程名列表（不含 .exe，不区分大小写）
  updatedAtMs: number;
}

export interface DevicePresence {
  deviceId: string;
  deviceName: string;
  platform: PlatformType;
  isActive: boolean;
  connected: boolean;
  lastInputAtMs: number;
  leaseExpiresAtMs: number;
  lastSeenAtMs: number;
}

export interface HandoffNotice {
  fromDeviceId: string;
  fromDeviceName: string;
  fromPlatform: PlatformType;
  toDeviceId: string;
  toDeviceName: string;
  toPlatform: PlatformType;
  gapSec: number;
  atMs: number;
}

export interface EyeStateSnapshot {
  phase: EyePhase;
  accumulatedActiveMs: number;
  activeSegmentStartMs: number | null;
  lastActiveAtMs: number | null;
  nextBreakAtMs: number | null;
  restEndsAtMs: number | null;
  snoozeUntilMs: number | null;
  currentBreakType: BreakType;
  cycleCount: number;
  primaryDeviceId: string | null;
  primaryDeviceName: string | null;
  primaryDevicePlatform: PlatformType | null;
  lastHandoff: HandoffNotice | null;
  activeDeviceIds: string[];
  inGame: boolean;               // 当前是否正在游戏/全屏防打扰中
  gameName: string | null;       // 识别到的游戏或模式名称
  breakDeferredByGame: boolean;  // 用眼时间已到，因正在游戏暂缓，对局结束后立即弹出
  version: number;
  updatedAtMs: number;
}

export interface ActivitySegment {
  id: string;
  deviceId: string;
  platform: PlatformType;
  startedAtMs: number;
  endedAtMs: number;
  source: 'realtime' | 'offline_sync' | 'usage_stats';
}

export interface BreakRecord {
  id: string;
  deviceId: string | null;
  breakType: BreakType | 'auto_rest';
  scheduledAtMs: number;
  completedAtMs: number | null;
  durationSec: number;
  status: BreakRecordStatus;
}

export interface DailyStatItem {
  date: string;                  // YYYY-MM-DD (local/UTC date key)
  deduplicatedActiveSec: number; // 区间并集去重后的真实用眼秒数
  desktopActiveSec: number;
  mobileActiveSec: number;
  completedBreaks: number;
  autoRestedBreaks: number;
  skippedBreaks: number;
  snoozedCount: number;
  longestContinuousSec: number;
}

export interface StatsSummary {
  today: DailyStatItem;
  last7Days: DailyStatItem[];
  complianceRate: number;        // 0 ~ 100
  streakDays: number;
}

export interface OfflineEventItem {
  eventId: string;
  type: 'device.active' | 'device.idle' | 'break.action';
  deviceId: string;
  deviceName?: string;
  platform?: PlatformType;
  action?: BreakActionType;
  snoozeSec?: number;
  lastInputAtMs?: number;
  clientTsMs: number;
}

// WebSocket Client -> Server 协议
export type ClientWsMessage =
  | {
      type: 'hello';
      deviceId: string;
      deviceName: string;
      platform: PlatformType;
      isActive?: boolean;
      clientTsMs: number;
    }
  | {
      type: 'device.active';
      eventId: string;
      deviceId: string;
      deviceName?: string;
      platform?: PlatformType;
      clientTsMs: number;
    }
  | {
      type: 'device.idle';
      eventId: string;
      deviceId: string;
      lastInputAtMs: number;
      clientTsMs: number;
    }
  | {
      type: 'break.action';
      eventId: string;
      deviceId: string;
      action: BreakActionType;
      snoozeSec?: number;
      clientTsMs: number;
    }
  | {
      type: 'device.game_state';
      deviceId: string;
      inGame: boolean;
      gameName: string | null;
      clientTsMs: number;
    }
  | {
      type: 'ping';
      clientTsMs: number;
    };

// WebSocket Server -> Client 协议
export type ServerWsMessage =
  | {
      type: 'welcome';
      serverTimeMs: number;
      state: EyeStateSnapshot;
      settings: UserSettings;
      devices: DevicePresence[];
      lanUrls: string[];
    }
  | {
      type: 'state.updated';
      serverTimeMs: number;
      state: EyeStateSnapshot;
      devices: DevicePresence[];
    }
  | {
      type: 'settings.updated';
      serverTimeMs: number;
      settings: UserSettings;
    }
  | {
      type: 'break.trigger';
      serverTimeMs: number;
      targetDeviceId: string | null;
      breakType: BreakType;
      durationSec: number;
      reminderMode: ReminderMode;
      afterGame?: boolean;
      state: EyeStateSnapshot;
    }
  | {
      type: 'pong';
      clientTsMs: number;
      serverTimeMs: number;
    }
  | {
      type: 'error';
      message: string;
    };
