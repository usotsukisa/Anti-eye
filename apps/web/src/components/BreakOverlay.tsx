import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Clock, Eye, Gamepad2, SkipForward, Sparkles } from 'lucide-react';
import type { BreakActionType, EyeState, UserSettings } from '@anti-eye/shared';
import { formatMmSs } from './TimerRing';

const EYE_TIPS = [
  '向 6 米（20 英尺）外的远处窗景或绿植凝望，让紧绷的睫状肌彻底放松。',
  '刻意缓慢眨眼 10 次，均匀涂抹泪膜，缓解屏幕注视带来的干涩。',
  '闭上双眼深呼吸 3 次，轻轻放松眼周肌肉与肩颈。',
  '抬头离开屏幕喝一口温水，结束后会自动收起并轻音提醒。',
];

interface BreakOverlayProps {
  state: EyeState;
  settings: UserSettings;
  remainingMs: number;
  afterGame?: boolean;
  onAction: (action: BreakActionType, snoozeSec?: number) => void;
}

export const BreakOverlay: React.FC<BreakOverlayProps> = ({
  state,
  settings,
  remainingMs,
  afterGame = false,
  onAction,
}) => {
  const [tipIndex] = useState(() => Math.floor(Math.random() * EYE_TIPS.length));
  const [holdProgress, setHoldProgress] = useState(0);
  const holdTimerRef = useRef<number | null>(null);

  const isResting = state.phase === 'RESTING';
  const isStrict = settings.reminderMode === 'strict';
  const isLong = state.currentBreakType === 'long';
  const targetSec = isLong ? settings.longBreakSec : settings.shortBreakSec;

  useEffect(() => {
    return () => {
      if (holdTimerRef.current) clearInterval(holdTimerRef.current);
    };
  }, []);

  const startHoldSkip = () => {
    const start = Date.now();
    holdTimerRef.current = window.setInterval(() => {
      const p = Math.min(100, ((Date.now() - start) / 2000) * 100);
      setHoldProgress(p);
      if (p >= 100) {
        if (holdTimerRef.current) clearInterval(holdTimerRef.current);
        holdTimerRef.current = null;
        setHoldProgress(0);
        onAction('skip');
      }
    }, 40);
  };

  const cancelHoldSkip = () => {
    if (holdTimerRef.current) {
      clearInterval(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    setHoldProgress(0);
  };

  return (
    <div className="break-overlay-backdrop" role="dialog" aria-modal="true" aria-label="护眼远眺提醒">
      <div className="break-overlay-card">
        <span className="md3-chip md3-chip-active" style={{ borderRadius: 999 }}>
          {afterGame ? <Gamepad2 size={15} /> : <Sparkles size={14} />}
          {afterGame
            ? '刚结束一局游戏 · 局后护眼'
            : isLong
              ? `长休息 · ${Math.round(targetSec / 60)} 分钟`
              : `20-20-20 远眺 · ${targetSec} 秒`}
        </span>

        <div className="breathing-orb">
          <div className="breathing-orb-inner">
            {isResting ? (
              <span>{formatMmSs(remainingMs)}</span>
            ) : (
              <Eye size={42} strokeWidth={2.2} />
            )}
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <h2 style={{ margin: 0, fontSize: 25, fontWeight: 700, letterSpacing: '-0.4px' }}>
            {isResting
              ? '放松双眼，凝望远方'
              : afterGame
                ? '刚打完一局，趁间隙护个眼吧'
                : '用眼时间到，让眼睛喘口气'}
          </h2>
          <p className="md3-muted" style={{ margin: 0, fontSize: 14, lineHeight: 1.6 }}>
            {EYE_TIPS[tipIndex]}
          </p>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, justifyContent: 'center', marginTop: 6 }}>
          {!isResting ? (
            <>
              <button className="md3-btn md3-btn-filled" onClick={() => onAction('start_rest')}>
                <Eye size={18} />
                开始远眺 ({isLong ? `${Math.round(targetSec / 60)}m` : `${targetSec}s`})
              </button>
              {!isStrict && (
                <>
                  <button className="md3-btn md3-btn-tonal" onClick={() => onAction('snooze', 300)}>
                    <Clock size={17} />
                    推迟 5 分钟
                  </button>
                  <button className="md3-btn md3-btn-text" onClick={() => onAction('skip')}>
                    <SkipForward size={17} />
                    跳过本轮
                  </button>
                </>
              )}
            </>
          ) : (
            !isStrict && (
              <>
                <button className="md3-btn md3-btn-tonal" onClick={() => onAction('snooze', 120)}>
                  <Clock size={17} />
                  推迟 2 分钟
                </button>
                <button className="md3-btn md3-btn-text" onClick={() => onAction('complete_rest')}>
                  <CheckCircle2 size={17} />
                  提前结束
                </button>
              </>
            )
          )}
        </div>

        {isStrict && (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, marginTop: 4 }}>
            <button
              className="md3-btn md3-btn-outlined"
              style={{ height: 38, fontSize: 12.5, position: 'relative', overflow: 'hidden' }}
              onPointerDown={startHoldSkip}
              onPointerUp={cancelHoldSkip}
              onPointerLeave={cancelHoldSkip}
            >
              <span
                style={{
                  position: 'absolute',
                  left: 0,
                  top: 0,
                  bottom: 0,
                  width: `${holdProgress}%`,
                  background: 'var(--md-error-container)',
                  zIndex: 0,
                  transition: 'width 40ms linear',
                }}
              />
              <span style={{ position: 'relative', zIndex: 1 }}>
                严格模式 · 长按 2 秒紧急退出
              </span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
