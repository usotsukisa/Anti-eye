import React from 'react';
import {
  ArrowRightLeft,
  CheckCircle2,
  Clock,
  Eye,
  Flame,
  Gamepad2,
  Laptop,
  Pause,
  Play,
  QrCode,
  RotateCcw,
  Smartphone,
} from 'lucide-react';
import type {
  BreakActionType,
  DevicePresence,
  EyeStateSnapshot,
  PlatformType,
  StatsSummary,
  UserSettings,
} from '@anti-eye/shared';
import { getNextBreakType } from '@anti-eye/shared';
import { TimerRing } from '../components/TimerRing';

interface DashboardPageProps {
  state: EyeStateSnapshot;
  settings: UserSettings;
  devices: DevicePresence[];
  stats: StatsSummary | null;
  remainingMs: number;
  progress: number;
  currentDeviceId: string;
  isDesktop: boolean;
  onAction: (action: BreakActionType, snoozeSec?: number) => void;
  onToggleGameMode: (enabled: boolean) => void;
  onOpenQr: () => void;
}

export function formatDurationZh(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  if (s < 60) return `${s}秒`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}分钟`;
  const h = Math.floor(m / 60);
  const remM = m % 60;
  return remM > 0 ? `${h}小时${remM}分` : `${h}小时`;
}

export function PlatformIcon({ platform, size = 16 }: { platform: PlatformType; size?: number }) {
  if (platform === 'android' || platform === 'ios') {
    return <Smartphone size={size} />;
  }
  return <Laptop size={size} />;
}

export const DashboardPage: React.FC<DashboardPageProps> = ({
  state,
  settings,
  devices,
  stats,
  remainingMs,
  progress,
  currentDeviceId,
  isDesktop,
  onAction,
  onToggleGameMode,
  onOpenQr,
}) => {
  const nextBreakIsLong = getNextBreakType(state.cycleCount, settings) === 'long';
  const isPaused = state.phase === 'PAUSED';
  const isResting = state.phase === 'RESTING';

  const recentHandoff =
    state.lastHandoff && Date.now() - state.lastHandoff.atMs < 15 * 60 * 1000
      ? state.lastHandoff
      : null;

  return (
    <>
      {/* 游戏防打扰实时提示条 */}
      {state.inGame && (
        <div
          className="md3-card-tonal"
          style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13.5, fontWeight: 500 }}>
            <Gamepad2 size={19} />
            <span>
              <strong>游戏防打扰中（{state.gameName || '全屏游戏'}）：</strong>
              {state.breakDeferredByGame
                ? '本轮用眼时间已到，已暂缓弹窗，将在本局结束后立即提醒你休息！'
                : '对局期间不会弹窗打断你，若到点将在本局结束后提示。'}
            </span>
          </div>
          {isDesktop && (
            <button
              className="md3-btn md3-btn-outlined"
              style={{ height: 34, padding: '0 14px', fontSize: 12.5 }}
              onClick={() => onToggleGameMode(false)}
            >
              结束本局
            </button>
          )}
        </div>
      )}

      {/* 跨端无缝接力实时提示条 */}
      {recentHandoff && (
        <div
          className="md3-card-tertiary"
          style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13.5, fontWeight: 500 }}>
            <ArrowRightLeft size={18} />
            <span>
              <strong>无缝接力中：</strong>
              已从「{recentHandoff.fromDeviceName}」无缝衔接至「{recentHandoff.toDeviceName}」
              {recentHandoff.gapSec > 0 ? `（切换间隔 ${recentHandoff.gapSec} 秒，未中断用眼计时）` : '（双端协同计时，不重复叠加）'}
            </span>
          </div>
        </div>
      )}

      {/* 主计时核心卡片 */}
      <section className="md3-card-elevated">
        <div className="timer-hero">
          <TimerRing
            remainingMs={remainingMs}
            progress={progress}
            phase={state.phase}
            cycleCount={state.cycleCount}
            cyclesPerLongBreak={settings.cyclesPerLongBreak}
            nextBreakIsLong={nextBreakIsLong}
          />

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, justifyContent: 'center' }}>
            {!isResting ? (
              <button className="md3-btn md3-btn-filled" onClick={() => onAction('start_rest')}>
                <Eye size={18} />
                立即远眺 ({nextBreakIsLong ? `${Math.round(settings.longBreakSec / 60)}分` : `${settings.shortBreakSec}秒`})
              </button>
            ) : (
              <button className="md3-btn md3-btn-filled" onClick={() => onAction('complete_rest')}>
                <CheckCircle2 size={18} />
                完成休息
              </button>
            )}

            <button className="md3-btn md3-btn-tonal" onClick={() => onAction('snooze', 300)}>
              <Clock size={17} />
              推迟 5 分钟
            </button>

            <button
              className="md3-btn md3-btn-outlined"
              onClick={() => onAction(isPaused ? 'resume' : 'pause')}
            >
              {isPaused ? <Play size={17} /> : <Pause size={17} />}
              {isPaused ? '恢复计时' : '暂停'}
            </button>

            {isDesktop && (
              <button
                className={`md3-btn ${state.inGame ? 'md3-btn-tonal' : 'md3-btn-outlined'}`}
                onClick={() => onToggleGameMode(!state.inGame)}
                title="开启后对局期间不弹窗，结束游戏后再提醒"
              >
                <Gamepad2 size={17} />
                {state.inGame ? '退出游戏防打扰' : '游戏防打扰'}
              </button>
            )}

            <button
              className="md3-btn md3-btn-text"
              onClick={() => onAction('reset')}
              title="清空本轮累计用眼时间"
            >
              <RotateCcw size={16} />
              重置
            </button>
          </div>
        </div>
      </section>

      {/* 在线协同设备概览 */}
      <section className="md3-card">
        <div className="md3-card-header">
          <div className="md3-card-title">
            <ArrowRightLeft size={18} color="var(--md-primary)" />
            多端接力状态
          </div>
          <button className="md3-btn md3-btn-text" style={{ height: 34, fontSize: 13 }} onClick={onOpenQr}>
            <QrCode size={15} />
            连接 Android 手机
          </button>
        </div>

        {devices.length === 0 ? (
          <div className="md3-muted">正在等待设备接入同步房间…</div>
        ) : (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
            {devices.map((d) => {
              const isSelf = d.deviceId === currentDeviceId;
              const isPrimary = d.deviceId === state.primaryDeviceId;
              return (
                <div
                  key={d.deviceId}
                  className={`md3-chip ${d.isActive ? 'md3-chip-active' : ''}`}
                  style={{ height: 38, padding: '0 14px', borderRadius: 14 }}
                >
                  <span className={`md3-dot ${d.isActive ? 'live' : d.connected ? 'warn' : ''}`} />
                  <PlatformIcon platform={d.platform} size={15} />
                  <span>
                    {d.deviceName}
                    {isSelf ? ' (本机)' : ''}
                  </span>
                  <span style={{ opacity: 0.72, fontSize: 11.5 }}>
                    {d.isActive ? (isPrimary ? '· 活跃主端' : '· 活跃') : d.connected ? '· 空闲' : '· 离线'}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 今日护眼速览 3 指标卡片 */}
      <section className="grid-3">
        <div className="md3-card-tonal">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, opacity: 0.85 }}>
            <Eye size={16} />
            今日真实用眼（已去重）
          </div>
          <div className="metric-value" style={{ marginTop: 8 }}>
            {stats ? formatDurationZh(stats.today.deduplicatedActiveSec) : '0分钟'}
          </div>
          <div style={{ fontSize: 12, opacity: 0.78, marginTop: 4 }}>
            桌面 {stats ? formatDurationZh(stats.today.desktopActiveSec) : '0分'} · 手机{' '}
            {stats ? formatDurationZh(stats.today.mobileActiveSec) : '0分'}
          </div>
        </div>

        <div className="md3-card">
          <div className="md3-muted" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <CheckCircle2 size={16} color="var(--md-primary)" />
            今日护眼休息
          </div>
          <div className="metric-value" style={{ marginTop: 8 }}>
            {stats ? stats.today.completedBreaks + stats.today.autoRestedBreaks : 0} 次
          </div>
          <div className="md3-muted" style={{ marginTop: 4 }}>
            7 日达成率 {stats ? stats.complianceRate : 100}%
          </div>
        </div>

        <div className="md3-card">
          <div className="md3-muted" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Flame size={16} color="var(--md-tertiary)" />
            连续护眼打卡
          </div>
          <div className="metric-value" style={{ marginTop: 8 }}>
            {stats ? stats.streakDays : 1} 天
          </div>
          <div className="md3-muted" style={{ marginTop: 4 }}>
            最长连续用眼 {stats ? formatDurationZh(stats.today.longestContinuousSec) : '0分钟'}
          </div>
        </div>
      </section>
    </>
  );
};
