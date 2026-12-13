import React, { useEffect, useState } from 'react';
import { Bell, Gamepad2, Monitor, Moon, Palette, RotateCcw, Shield, Sliders, Sun, Volume2 } from 'lucide-react';
import { DEFAULT_GAME_PROCESSES, type UserSettings } from '@anti-eye/shared';
import { MD3_PALETTES, ThemeMode, ThemeSeedId } from '../theme/md3';

interface SettingsPageProps {
  settings: UserSettings;
  onUpdateSettings: (patch: Partial<UserSettings>) => void;
  themeSeed: ThemeSeedId;
  themeMode: ThemeMode;
  onChangeTheme: (seed: ThemeSeedId, mode: ThemeMode) => void;
  isElectron: boolean;
  isDesktop: boolean;
  autoLaunch: boolean;
  onToggleAutoLaunch: (enabled: boolean) => void;
}

const PRESETS: Array<{ label: string; desc: string; patch: Partial<UserSettings> }> = [
  {
    label: '经典 20-20-20',
    desc: '每 20 分钟远眺 20 秒',
    patch: { workDurationSec: 1200, shortBreakSec: 20, longBreakSec: 300, cyclesPerLongBreak: 3, autoResetIdleSec: 20 },
  },
  {
    label: '番茄护眼',
    desc: '25 分钟用眼 / 5 分钟休息',
    patch: { workDurationSec: 1500, shortBreakSec: 60, longBreakSec: 300, cyclesPerLongBreak: 2, autoResetIdleSec: 30 },
  },
  {
    label: '深度专注',
    desc: '45 分钟用眼 / 5 分钟长休',
    patch: { workDurationSec: 2700, shortBreakSec: 30, longBreakSec: 300, cyclesPerLongBreak: 2, autoResetIdleSec: 30 },
  },
  {
    label: '快速演示模式',
    desc: '1 分钟提醒 / 15 秒远眺（便于测试）',
    patch: { workDurationSec: 60, shortBreakSec: 15, longBreakSec: 30, cyclesPerLongBreak: 3, autoResetIdleSec: 15 },
  },
];

export const SettingsPage: React.FC<SettingsPageProps> = ({
  settings,
  onUpdateSettings,
  themeSeed,
  themeMode,
  onChangeTheme,
  isElectron,
  isDesktop,
  autoLaunch,
  onToggleAutoLaunch,
}) => {
  const [gameListText, setGameListText] = useState(() => (settings.gameProcesses || []).join(', '));

  useEffect(() => {
    setGameListText((settings.gameProcesses || []).join(', '));
  }, [settings.gameProcesses]);

  const commitGameProcesses = () => {
    const parsed = gameListText
      .split(/[,，\n]+/)
      .map((s) => s.trim().replace(/\.exe$/i, ''))
      .filter(Boolean);
    onUpdateSettings({ gameProcesses: parsed });
  };

  return (
    <>
      {/* 一键护眼预设 */}
      <section className="md3-card-elevated">
        <div className="md3-card-header">
          <div className="md3-card-title">
            <Sliders size={18} color="var(--md-primary)" />
            护眼节奏预设（修改将实时同步到所有设备）
          </div>
        </div>

        <div className="grid-2">
          {PRESETS.map((p) => {
            const active =
              settings.workDurationSec === p.patch.workDurationSec &&
              settings.shortBreakSec === p.patch.shortBreakSec;
            return (
              <button
                key={p.label}
                className={`swatch-btn ${active ? 'active' : ''}`}
                onClick={() => onUpdateSettings(p.patch)}
              >
                <div>
                  <div style={{ fontWeight: 600, fontSize: 14.5 }}>{p.label}</div>
                  <div style={{ fontSize: 12.5, opacity: 0.78, marginTop: 2 }}>{p.desc}</div>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* 精细化时长滑块 */}
      <section className="md3-card-elevated">
        <div className="md3-card-title" style={{ marginBottom: 12 }}>
          <Bell size={18} color="var(--md-primary)" />
          计时与无缝接力参数
        </div>

        <div className="setting-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span>单轮连续用眼时长</span>
            <strong>{Math.round(settings.workDurationSec / 60)} 分钟</strong>
          </div>
          <input
            type="range"
            className="md3-slider"
            min={1}
            max={60}
            value={Math.round(settings.workDurationSec / 60)}
            onChange={(e) => onUpdateSettings({ workDurationSec: Number(e.target.value) * 60 })}
          />
        </div>

        <div className="setting-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span>短休远眺时长</span>
            <strong>{settings.shortBreakSec} 秒</strong>
          </div>
          <input
            type="range"
            className="md3-slider"
            min={10}
            max={120}
            step={5}
            value={settings.shortBreakSec}
            onChange={(e) => onUpdateSettings({ shortBreakSec: Number(e.target.value) })}
          />
        </div>

        <div className="setting-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span>自然休息自动重置阈值（所有设备空闲多久视为已休息）</span>
            <strong>{settings.autoResetIdleSec} 秒</strong>
          </div>
          <input
            type="range"
            className="md3-slider"
            min={10}
            max={120}
            step={5}
            value={settings.autoResetIdleSec}
            onChange={(e) => onUpdateSettings({ autoResetIdleSec: Number(e.target.value) })}
          />
          <span className="md3-muted">
            低于该时间切换 PC ↔ 手机将触发「无缝接力」；超过该时间则自动清零计时。
          </span>
        </div>

        <div className="setting-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span>Windows 键鼠无操作空闲判定</span>
            <strong>{settings.idleDetectSec} 秒</strong>
          </div>
          <input
            type="range"
            className="md3-slider"
            min={15}
            max={180}
            step={5}
            value={settings.idleDetectSec}
            onChange={(e) => onUpdateSettings({ idleDetectSec: Number(e.target.value) })}
          />
        </div>
      </section>

      {/* 提醒模式与免打扰 */}
      <section className="md3-card-elevated">
        <div className="md3-card-title" style={{ marginBottom: 8 }}>
          <Shield size={18} color="var(--md-primary)" />
          提醒方式与防打扰
        </div>

        <div className="setting-row">
          <div>
            <div style={{ fontWeight: 500 }}>休息提醒强度</div>
            <div className="md3-muted">严格模式将锁定全屏护眼遮罩（长按 2 秒可紧急退出）</div>
          </div>
          <div className="md3-segmented">
            <button
              className={settings.reminderMode === 'gentle' ? 'active' : ''}
              onClick={() => onUpdateSettings({ reminderMode: 'gentle' })}
            >
              温和模式
            </button>
            <button
              className={settings.reminderMode === 'strict' ? 'active' : ''}
              onClick={() => onUpdateSettings({ reminderMode: 'strict' })}
            >
              严格模式
            </button>
          </div>
        </div>

        <div className="setting-row">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Volume2 size={18} color="var(--md-on-surface-variant)" />
            <div>
              <div style={{ fontWeight: 500 }}>柔和提示音</div>
              <div className="md3-muted">休息开始与远眺结束时播放轻柔风铃音</div>
            </div>
          </div>
          <button
            role="switch"
            aria-checked={settings.soundEnabled}
            className={`md3-switch ${settings.soundEnabled ? 'checked' : ''}`}
            onClick={() => onUpdateSettings({ soundEnabled: !settings.soundEnabled })}
          />
        </div>

        <div className="setting-row">
          <div>
            <div style={{ fontWeight: 500 }}>夜间免打扰时段</div>
            <div className="md3-muted">
              {settings.dndStart} – {settings.dndEnd} 期间暂不弹出休息遮罩
            </div>
          </div>
          <button
            role="switch"
            aria-checked={settings.dndEnabled}
            className={`md3-switch ${settings.dndEnabled ? 'checked' : ''}`}
            onClick={() => onUpdateSettings({ dndEnabled: !settings.dndEnabled })}
          />
        </div>

        {isElectron && (
          <div className="setting-row">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <Monitor size={18} color="var(--md-on-surface-variant)" />
              <div>
                <div style={{ fontWeight: 500 }}>Windows 开机自动启动</div>
                <div className="md3-muted">开机静默驻留系统托盘，持续守护双眼</div>
              </div>
            </div>
            <button
              role="switch"
              aria-checked={autoLaunch}
              className={`md3-switch ${autoLaunch ? 'checked' : ''}`}
              onClick={() => onToggleAutoLaunch(!autoLaunch)}
            />
          </div>
        )}
      </section>

      {/* 游戏防打扰（仅 Windows / 桌面端展示，手机端保持简洁） */}
      {isDesktop && (
        <section className="md3-card-elevated">
          <div className="md3-card-header">
            <div className="md3-card-title">
              <Gamepad2 size={18} color="var(--md-primary)" />
              游戏防打扰（局后提醒）
            </div>
            <button
              className="md3-btn md3-btn-text"
              style={{ height: 32, fontSize: 12.5 }}
              onClick={() => onUpdateSettings({ gameProcesses: [...DEFAULT_GAME_PROCESSES] })}
            >
              <RotateCcw size={14} />
              恢复默认游戏名单
            </button>
          </div>

          <div className="setting-row">
            <div>
              <div style={{ fontWeight: 500 }}>自动识别全屏游戏与游戏进程</div>
              <div className="md3-muted">
                检测到 Direct3D 全屏、无边框全屏或下方名单中的游戏时，暂缓弹窗，待一局游戏结束退出后再提示休息
              </div>
            </div>
            <button
              role="switch"
              aria-checked={settings.gameModeAutoDetect}
              className={`md3-switch ${settings.gameModeAutoDetect ? 'checked' : ''}`}
              onClick={() => onUpdateSettings({ gameModeAutoDetect: !settings.gameModeAutoDetect })}
            />
          </div>

          <div className="setting-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span>退出游戏后延迟弹出提醒（防止对局中快速 Alt+Tab 误弹窗）</span>
              <strong>{settings.gameResumeDelaySec} 秒</strong>
            </div>
            <input
              type="range"
              className="md3-slider"
              min={0}
              max={15}
              step={1}
              value={settings.gameResumeDelaySec}
              onChange={(e) => onUpdateSettings({ gameResumeDelaySec: Number(e.target.value) })}
            />
          </div>

          <div className="setting-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>游戏进程识别名单（支持窗口化/无边框游戏，逗号分隔，无需写 .exe）</span>
            </div>
            <textarea
              className="md3-input"
              style={{ height: 84, padding: '10px 14px', resize: 'vertical', lineHeight: 1.5 }}
              value={gameListText}
              onChange={(e) => setGameListText(e.target.value)}
              onBlur={commitGameProcesses}
              placeholder="例如：League of Legends, VALORANT-Win64-Shipping, cs2, GenshinImpact"
            />
            <span className="md3-muted">
              已内置 LOL 对局进程（结算返回大厅自动弹窗）、Valorant、CS2、Dota2、原神、星铁、PUBG、Apex、守望先锋、永劫无间、三角洲行动、黑神话悟空等常见游戏，失去焦点自动保存。
            </span>
          </div>
        </section>
      )}

      {/* Material Design 3 主题配色工作室 */}
      <section className="md3-card-elevated">
        <div className="md3-card-header">
          <div className="md3-card-title">
            <Palette size={18} color="var(--md-primary)" />
            Material Design 3 动态主题
          </div>
          <div className="md3-segmented">
            <button
              className={themeMode === 'light' ? 'active' : ''}
              onClick={() => onChangeTheme(themeSeed, 'light')}
            >
              <Sun size={14} /> 浅色
            </button>
            <button
              className={themeMode === 'system' ? 'active' : ''}
              onClick={() => onChangeTheme(themeSeed, 'system')}
            >
              跟随系统
            </button>
            <button
              className={themeMode === 'dark' ? 'active' : ''}
              onClick={() => onChangeTheme(themeSeed, 'dark')}
            >
              <Moon size={14} /> 深色
            </button>
          </div>
        </div>

        <div className="grid-2">
          {Object.values(MD3_PALETTES).map((p) => (
            <button
              key={p.id}
              className={`swatch-btn ${themeSeed === p.id ? 'active' : ''}`}
              onClick={() => onChangeTheme(p.id, themeMode)}
            >
              <span className="swatch-circle" style={{ background: p.swatch }} />
              <div>
                <div style={{ fontWeight: 600, fontSize: 14 }}>{p.name}</div>
                <div style={{ fontSize: 12, opacity: 0.78 }}>{p.subtitle}</div>
              </div>
            </button>
          ))}
        </div>
      </section>
    </>
  );
};
