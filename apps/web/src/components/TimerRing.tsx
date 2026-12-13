import React from 'react';
import type { EyePhase } from '@anti-eye/shared';

interface TimerRingProps {
  remainingMs: number;
  progress: number; // 0 ~ 1
  phase: EyePhase;
  cycleCount: number;
  cyclesPerLongBreak: number;
  nextBreakIsLong: boolean;
}

export function formatMmSs(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function getPhaseMeta(phase: EyePhase): { label: string; colorVar: string; badgeClass: string } {
  switch (phase) {
    case 'ACTIVE':
      return { label: '用眼计时中', colorVar: 'var(--md-primary)', badgeClass: 'md3-chip md3-chip-active' };
    case 'RESTING':
      return { label: '正在远眺护眼', colorVar: 'var(--md-tertiary)', badgeClass: 'md3-chip md3-chip-active' };
    case 'BREAK_DUE':
      return { label: '该休息啦！', colorVar: 'var(--md-error)', badgeClass: 'md3-chip md3-chip-warn' };
    case 'SNOOZED':
      return { label: '已推迟提醒', colorVar: 'var(--md-tertiary)', badgeClass: 'md3-chip' };
    case 'PAUSED':
      return { label: '已暂停计时', colorVar: 'var(--md-outline)', badgeClass: 'md3-chip' };
    case 'IDLE':
    default:
      return { label: '全设备空闲', colorVar: 'var(--md-secondary)', badgeClass: 'md3-chip' };
  }
}

export const TimerRing: React.FC<TimerRingProps> = ({
  remainingMs,
  progress,
  phase,
  cycleCount,
  cyclesPerLongBreak,
  nextBreakIsLong,
}) => {
  const size = 264;
  const stroke = 14;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(1, progress));
  const dashOffset = circumference * (1 - clamped);
  const meta = getPhaseMeta(phase);

  return (
    <div className="timer-ring-wrap">
      <svg width="100%" height="100%" viewBox={`0 0 ${size} ${size}`} style={{ transform: 'rotate(-90deg)' }}>
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="var(--md-surface-container-highest)"
          strokeWidth={stroke}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={meta.colorVar}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          style={{ transition: 'stroke-dashoffset 400ms var(--md-ease), stroke 300ms var(--md-ease)' }}
        />
      </svg>

      <div className="timer-ring-center">
        <span className={meta.badgeClass} style={{ height: 28, fontSize: 12 }}>
          {meta.label}
        </span>

        <div className="timer-digits">{formatMmSs(remainingMs)}</div>

        <div className="md3-muted" style={{ fontSize: 12.5 }}>
          {phase === 'RESTING'
            ? '放松睫状肌 · 凝望 6 米外'
            : nextBreakIsLong
              ? '本轮结束后进入长休'
              : '20-20-20 科学护眼'}
        </div>

        {/* 轮次进度小圆点 */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4 }} title="距离长休轮次进度">
          {Array.from({ length: Math.max(1, cyclesPerLongBreak) }).map((_, i) => {
            const filled = i < (cycleCount % Math.max(1, cyclesPerLongBreak));
            return (
              <span
                key={i}
                style={{
                  width: filled ? 18 : 7,
                  height: 7,
                  borderRadius: 99,
                  background: filled ? 'var(--md-primary)' : 'var(--md-outline-variant)',
                  transition: 'all 260ms var(--md-ease)',
                }}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
};
