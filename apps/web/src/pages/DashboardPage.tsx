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
  const restLabel = nextBreakIsLong
    ? `${Math.round(settings.longBreakSec / 60)}分钟`
    : `${settings.shortBreakSec}秒`;

  const recentHandoff =
    state.lastHandoff && Date.now() - state.lastHandoff.atMs < 15 * 60 * 1000
      ? state.lastHandoff
      : null;

  return (
    <>
      {/* 游戏防打扰实时提示条（PC 端可手动关闭，手机端仅静默展示状态） */}
      {state.inGame && (
        <div
          className="md3-card-tonal"
          style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13, fontWeight: 500 }}>
            <Gamepad2 size={18} style={{ flexShrink: 0 }} />
            <span>
              <strong>游戏中（{state.gameName || '全屏游戏'}）</strong>
              {state.breakDeferredByGame ? ' · 提醒已暂缓至本局结束后' : ' · 对局期间不弹窗打扰'}
            </span>
          </div>
          {isDesktop && (
            <button
              className="md3-btn md3-btn-outlined"
              style={{ height: 32, padding: '0 12px', fontSize: 12 }}
              onClick={() => onToggleGameMode(false)}
            >
              结束本局
            </button>
          )}
        </div>
      )}

      {/* 跨端无缝接力实时提示条 */}
      {recentHandoff && (
        <div className="md3-card-tertiary" style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13 }}>
          <ArrowRightLeft size={16} style={{ flexShrink: 0 }} />
          <span>
            已从 <strong>{recentHandoff.fromDeviceName}</strong> 无缝接力至{' '}
            <strong>{recentHandoff.toDeviceName}</strong>
            {recentHandoff.gapSec > 0 ? `（间隔 ${recentHandoff.gapSec}s）` : ''}
          </span>
        </div>
      )}

      {/* 主计时核心卡片（MD3 柔和渐变画布） */}
      <section className="timer-hero-card">
        <div className="timer-hero">
          <TimerRing
            remainingMs={remainingMs}
            progress={progress}
            phase={state.phase}
            cycleCount={state.cycleCount}
            cyclesPerLongBreak={settings.cyclesPerLongBreak}
            nextBreakIsLong={nextBreakIsLong}
          />

          {/* 桌面端水平按钮组 */}
          <div className="hero-actions-desktop">
            {!isResting ? (
              <button className="md3-btn md3-btn-filled" onClick={() => onAction('start_rest')}>
                <Eye size={18} />
                立即远眺 ({restLabel})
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

            <button className="md3-btn md3-btn-text" onClick={() => onAction('reset')} title="重置本轮">
              <RotateCcw size={16} />
              重置
            </button>
          </div>

          {/* 手机端大拇指人体工学按钮组：主大按钮 + 等宽三列次操作 */}
          <div className="hero-actions-mobile">
            {!isResting ? (
              <button className="md3-btn md3-btn-filled md3-btn-lg" onClick={() => onAction('start_rest')}>
                <Eye size={20} />
                立即远眺 · {restLabel}
              </button>
            ) : (
              <button className="md3-btn md3-btn-filled md3-btn-lg" onClick={() => onAction('complete_rest')}>
                <CheckCircle2 size={20} />
                提前完成休息
              </button>
            )}

            <div className="mobile-secondary-row">
              <button
                className="md3-btn md3-btn-tonal md3-btn-compact"
                onClick={() => onAction('snooze', 300)}
              >
                <Clock size={15} />
                推迟 5m
              </button>
              <button
                className="md3-btn md3-btn-surface md3-btn-compact"
                onClick={() => onAction(isPaused ? 'resume' : 'pause')}
              >
                {isPaused ? <Play size={15} /> : <Pause size={15} />}
                {isPaused ? '恢复' : '暂停'}
              </button>
              <button
                className="md3-btn md3-btn-surface md3-btn-compact"
                onClick={() => onAction('reset')}
              >
                <RotateCcw size={15} />
                重置
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* 今日速览 2 列 Bento 卡片（手机首屏一屏尽收眼底） */}
      <section className="bento-2">
        <div className="md3-card-primary-soft">
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, opacity: 0.85, fontWeight: 600 }}>
            <Eye size={15} />
            今日真实用眼
          </div>
          <div className="metric-value" style={{ marginTop: 8 }}>
            {stats ? formatDurationZh(stats.today.deduplicatedActiveSec) : '0分钟'}
          </div>
          <div style={{ fontSize: 11.5, opacity: 0.78, marginTop: 4 }}>
            PC {stats ? formatDurationZh(stats.today.desktopActiveSec) : '0分'} · 手机{' '}
            {stats ? formatDurationZh(stats.today.mobileActiveSec) : '0分'}
          </div>
        </div>

        <div className="md3-card">
          <div className="md3-muted" style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
            <Flame size={15} color="var(--md-primary)" />
            护眼达成与打卡
          </div>
          <div className="metric-value" style={{ marginTop: 8 }}>
            {stats ? stats.today.completedBreaks + stats.today.autoRestedBreaks : 0} 次
          </div>
          <div className="md3-muted" style={{ fontSize: 11.5, marginTop: 4 }}>
            达成率 {stats ? stats.complianceRate : 100}% · 连续 {stats ? stats.streakDays : 1} 天
          </div>
        </div>
      </section>

      {/* 横向滑动多端在线状态条 */}
      {(devices.length > 0 || isDesktop) && (
        <section className="md3-card" style={{ padding: '14px 16px' }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginBottom: 10,
            }}
          >
            <span style={{ fontSize: 13.5, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
              <ArrowRightLeft size={15} color="var(--md-primary)" />
              协同设备 ({devices.length})
            </span>
            {isDesktop && (
              <button
                className="md3-btn md3-btn-text"
                style={{ height: 28, fontSize: 12, padding: '0 8px' }}
                onClick={onOpenQr}
              >
                <QrCode size={14} />
                配对手机
              </button>
            )}
          </div>

          {devices.length === 0 ? (
            <div className="md3-muted">当前为单机模式，接入同一服务器后自动显示多端状态。</div>
          ) : (
            <div className="h-scroll-row">
              {devices.map((d) => {
                const isSelf = d.deviceId === currentDeviceId;
                return (
                  <div
                    key={d.deviceId}
                    className={`md3-chip ${d.isActive ? 'md3-chip-active' : ''}`}
                    style={{ height: 34, padding: '0 12px', flexShrink: 0 }}
                  >
                    <span className={`md3-dot ${d.isActive ? 'live' : d.connected ? 'warn' : ''}`} />
                    <PlatformIcon platform={d.platform} size={14} />
                    <span>
                      {d.deviceName}
                      {isSelf ? '(本机)' : ''}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}
    </>
  );
};
