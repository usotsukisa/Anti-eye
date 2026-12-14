import React from 'react';
import {
  BellRing,
  Clock,
  Eye,
  Gamepad2,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import type { BreakActionType, EyeState, UserSettings } from '@anti-eye/shared';
import { TimerRing, formatMmSs } from '../components/TimerRing';

interface DashboardPageProps {
  state: EyeState;
  settings: UserSettings;
  remainingMs: number;
  progress: number;
  isDesktop: boolean;
  manualGameMode: boolean;
  onToggleManualGameMode: (enabled: boolean) => void;
  onAction: (action: BreakActionType, snoozeSec?: number) => void;
}

export const DashboardPage: React.FC<DashboardPageProps> = ({
  state,
  settings,
  remainingMs,
  progress,
  isDesktop,
  manualGameMode,
  onToggleManualGameMode,
  onAction,
}) => {
  const isPaused = state.phase === 'PAUSED';
  const isResting = state.phase === 'RESTING';
  const nextBreakIsLong = (state.cycleCount + 1) % Math.max(1, settings.cyclesPerLongBreak) === 0;
  const showPreWarn = state.phase === 'ACTIVE' && state.preBreakWarned && remainingMs > 0;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Windows 桌面端专属：游戏防打扰状态条（移动端严格隐藏） */}
      {isDesktop && state.inGame && (
        <div
          className="md3-card-tertiary"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Gamepad2 size={20} />
            <div>
              <div style={{ fontWeight: 700, fontSize: 14 }}>
                游戏防打扰已开启 · {state.gameName || '全屏游戏中'}
              </div>
              <div style={{ fontSize: 12.5, opacity: 0.88 }}>
                {state.breakDeferredByGame
                  ? '护眼时间已到，已暂缓打扰，将在退出本局游戏后自动提醒'
                  : '对局期间绝不弹窗遮挡画面，切回桌面或结束游戏后再温柔提示'}
              </div>
            </div>
          </div>
          {manualGameMode && (
            <button
              className="md3-btn md3-btn-filled"
              style={{ height: 34, padding: '0 14px', fontSize: 12.5 }}
              onClick={() => onToggleManualGameMode(false)}
            >
              我打完了
            </button>
          )}
        </div>
      )}

      {/* T-15 秒远眺前轻预告条：忙时顺手点推迟 */}
      {showPreWarn && (
        <div
          className="md3-card-primary-soft"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <BellRing size={18} />
            <span style={{ fontWeight: 600, fontSize: 13.5 }}>
              {Math.max(1, Math.ceil(remainingMs / 1000))} 秒后{settings.autoStartRest ? '自动开始远眺' : '提醒休息'}
            </span>
          </div>
          <button
            className="md3-btn md3-btn-filled"
            style={{ height: 34, padding: '0 14px', fontSize: 12.5 }}
            onClick={() => onAction('snooze', 300)}
          >
            <Clock size={14} />
            推迟 5 分钟
          </button>
        </div>
      )}

      {/* MD3 Expressive Hero 画布 */}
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

          {/* 局域网无感接力轻提示（仅发生接力时显示一行，平时完全干净） */}
          {state.handoffNotice && (
            <div className="md3-chip md3-chip-active" style={{ fontSize: 12.5 }}>
              <Sparkles size={13} />
              {state.handoffNotice}
            </div>
          )}

          {/* 桌面端操作区 */}
          <div className="hero-actions-desktop">
            {isResting ? (
              <button className="md3-btn md3-btn-filled" onClick={() => onAction('complete_rest')}>
                <Eye size={18} />
                结束本轮远眺 ({formatMmSs(remainingMs)})
              </button>
            ) : (
              <button className="md3-btn md3-btn-filled" onClick={() => onAction('start_rest')}>
                <Eye size={18} />
                立即远眺 ({settings.shortBreakSec}s)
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
              {isPaused ? <Play size={16} /> : <Pause size={16} />}
              {isPaused ? '恢复守护' : '暂停'}
            </button>

            <button
              className="md3-btn md3-btn-outlined"
              onClick={() => onAction('reset')}
              title="将本轮倒计时重新归零"
            >
              <RotateCcw size={16} />
              重置
            </button>

            {isDesktop && (
              <button
                className={`md3-btn ${manualGameMode ? 'md3-btn-filled' : 'md3-btn-outlined'}`}
                onClick={() => onToggleManualGameMode(!manualGameMode)}
                title="开启后对局期间不弹窗，结束游戏后再提醒"
              >
                <Gamepad2 size={16} />
                {manualGameMode ? '游戏防打扰中' : '游戏防打扰'}
              </button>
            )}
          </div>

          {/* 移动端单手拇指热区 */}
          <div className="hero-actions-mobile">
            {isResting ? (
              <button
                className="md3-btn md3-btn-filled md3-btn-lg"
                onClick={() => onAction('complete_rest')}
              >
                <Eye size={19} />
                结束本轮远眺 ({formatMmSs(remainingMs)})
              </button>
            ) : (
              <button
                className="md3-btn md3-btn-filled md3-btn-lg"
                onClick={() => onAction('start_rest')}
              >
                <Eye size={19} />
                立即远眺 ({settings.shortBreakSec}s)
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

          {/* 极简一行说明 */}
          <p
            className="md3-muted"
            style={{ margin: 0, textAlign: 'center', maxWidth: 440 }}
          >
            {settings.autoStartRest
              ? '已开启 0 点击远眺 · 到点自动倒计时，结束轻音/轻震提醒'
              : '手动确认模式 · 到点弹窗提醒后手动开始远眺'}
            {' · '}离开屏幕 {settings.autoResetIdleSec} 秒自动重置
          </p>
        </div>
      </section>
    </div>
  );
};
