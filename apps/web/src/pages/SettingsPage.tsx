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
  trayLowMemoryMode: boolean;
  onToggleTrayLowMemory: (enabled: boolean) => void;
}

const PRESETS: Array<{ label: string; desc: string; patch: Partial<UserSettings> }> = [
  {
    label: '20-20-20 经典',
    desc: '20分用眼 / 20秒远眺',
    patch: { workDurationSec: 1200, shortBreakSec: 20, longBreakSec: 300, cyclesPerLongBreak: 3, autoResetIdleSec: 20 },
  },
  {
    label: '番茄护眼',
    desc: '25分用眼 / 5分休息',
    patch: { workDurationSec: 1500, shortBreakSec: 60, longBreakSec: 300, cyclesPerLongBreak: 2, autoResetIdleSec: 30 },
  },
  {
    label: '深度专注',
    desc: '45分用眼 / 5分长休',
    patch: { workDurationSec: 2700, shortBreakSec: 30, longBreakSec: 300, cyclesPerLongBreak: 2, autoResetIdleSec: 30 },
  },
  {
    label: '快速测试',
    desc: '1分提醒 / 15秒远眺',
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
  trayLowMemoryMode,
  onToggleTrayLowMemory,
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
      {/* 外观与 Material Design 3 动态主题（前置方便手机端一眼切换质感） */}
      <div className="md3-section-label">外观与 Material You 主题</div>
      <section className="md3-card-elevated" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
          <div className="md3-card-title">
            <Palette size={17} color="var(--md-primary)" />
            主题色彩与深浅模式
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
              自动
            </button>
            <button
              className={themeMode === 'dark' ? 'active' : ''}
              onClick={() => onChangeTheme(themeSeed, 'dark')}
            >
              <Moon size={14} /> 深色
            </button>
          </div>
        </div>

        <div className="h-scroll-row">
          {Object.values(MD3_PALETTES).map((p) => (
            <button
              key={p.id}
              className={`theme-pill ${themeSeed === p.id ? 'active' : ''}`}
              onClick={() => onChangeTheme(p.id, themeMode)}
            >
              <span className="swatch-circle" style={{ width: 16, height: 16, background: p.swatch }} />
              {p.name}
            </button>
          ))}
        </div>
      </section>

      {/* 一键护眼节奏预设（手机 2×2 紧凑 Bento 卡片） */}
      <div className="md3-section-label">护眼节奏预设（双端同步）</div>
      <section className="bento-2">
        {PRESETS.map((p) => {
          const active =
            settings.workDurationSec === p.patch.workDurationSec &&
            settings.shortBreakSec === p.patch.shortBreakSec;
          return (
            <button
              key={p.label}
              className={`swatch-btn ${active ? 'active' : ''}`}
              style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 4, padding: '14px 15px' }}
              onClick={() => onUpdateSettings(p.patch)}
            >
              <div style={{ fontWeight: 700, fontSize: 14 }}>{p.label}</div>
              <div style={{ fontSize: 12, opacity: 0.78 }}>{p.desc}</div>
            </button>
          );
        })}
      </section>

      {/* 精细化时长滑块 */}
      <div className="md3-section-label">计时与无缝接力参数</div>
      <section className="md3-card-elevated">
        <div className="md3-card-title" style={{ marginBottom: 8 }}>
          <Sliders size={17} color="var(--md-primary)" />
          自定义时长
        </div>

        <div className="setting-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: 14 }}>单轮连续用眼时长</span>
            <span className="md3-chip md3-chip-active" style={{ height: 26 }}>
              {Math.round(settings.workDurationSec / 60)} 分钟
            </span>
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
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: 14 }}>短休远眺时长</span>
            <span className="md3-chip md3-chip-active" style={{ height: 26 }}>
              {settings.shortBreakSec} 秒
            </span>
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
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: 14 }}>自然休息自动重置阈值</span>
            <span className="md3-chip" style={{ height: 26 }}>
              {settings.autoResetIdleSec} 秒
            </span>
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
            低于该时间切换电脑 ↔ 手机触发无缝接力；超过则视为眼睛已休息并清零。
          </span>
        </div>

        {isDesktop && (
          <div className="setting-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: 14 }}>Windows 键鼠无操作空闲判定</span>
              <span className="md3-chip" style={{ height: 26 }}>
                {settings.idleDetectSec} 秒
              </span>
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
        )}
      </section>

      {/* 提醒模式与免打扰 */}
      <div className="md3-section-label">提醒与免打扰</div>
      <section className="md3-card-elevated">
        <div className="md3-card-title" style={{ marginBottom: 4 }}>
          <Shield size={17} color="var(--md-primary)" />
          提醒行为
        </div>

        <div className="setting-row">
          <div>
            <div style={{ fontWeight: 600, fontSize: 14 }}>提醒强度</div>
            <div className="md3-muted">严格模式将强制遮罩（长按 2 秒紧急退出）</div>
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
              <div style={{ fontWeight: 600, fontSize: 14 }}>柔和提示音</div>
              <div className="md3-muted">休息开始与结束时播放轻柔风铃音</div>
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
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Bell size={18} color="var(--md-on-surface-variant)" />
            <div>
              <div style={{ fontWeight: 600, fontSize: 14 }}>夜间免打扰</div>
              <div className="md3-muted">
                {settings.dndStart} – {settings.dndEnd} 暂不弹窗提醒
              </div>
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
          <>
            <div className="setting-row">
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <Monitor size={18} color="var(--md-on-surface-variant)" />
                <div>
                  <div style={{ fontWeight: 600, fontSize: 14 }}>Windows 开机自动启动</div>
                  <div className="md3-muted">开机静默驻留系统托盘</div>
                </div>
              </div>
              <button
                role="switch"
                aria-checked={autoLaunch}
                className={`md3-switch ${autoLaunch ? 'checked' : ''}`}
                onClick={() => onToggleAutoLaunch(!autoLaunch)}
              />
            </div>

            <div className="setting-row">
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <Shield size={18} color="var(--md-primary)" />
                <div>
                  <div style={{ fontWeight: 600, fontSize: 14 }}>托盘极简省内存模式（推荐）</div>
                  <div className="md3-muted">
                    关闭窗口进入托盘后彻底释放界面渲染进程，后台内存从 ~130MB 降至 ~50MB，点击托盘随时秒开
                  </div>
                </div>
              </div>
              <button
                role="switch"
                aria-checked={trayLowMemoryMode}
                className={`md3-switch ${trayLowMemoryMode ? 'checked' : ''}`}
                onClick={() => onToggleTrayLowMemory(!trayLowMemoryMode)}
              />
            </div>
          </>
        )}
      </section>

      {/* 游戏防打扰（仅 Windows / 桌面端展示，手机端保持简洁） */}
      {isDesktop && (
        <>
          <div className="md3-section-label">桌面游戏防打扰</div>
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
                恢复默认名单
              </button>
            </div>

            <div className="setting-row">
              <div>
                <div style={{ fontWeight: 600, fontSize: 14 }}>自动识别全屏游戏与游戏进程</div>
                <div className="md3-muted">
                  检测到全屏游戏或下方名单中的进程时暂缓弹窗，一局游戏结束后再提醒休息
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
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 14 }}>退出游戏后延迟弹出（防快速 Alt+Tab 误触发）</span>
                <span className="md3-chip" style={{ height: 26 }}>
                  {settings.gameResumeDelaySec} 秒
                </span>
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
              <span style={{ fontSize: 14 }}>游戏进程识别名单（逗号分隔，无需 .exe）</span>
              <textarea
                className="md3-input"
                style={{ height: 84, padding: '10px 14px', resize: 'vertical', lineHeight: 1.5 }}
                value={gameListText}
                onChange={(e) => setGameListText(e.target.value)}
                onBlur={commitGameProcesses}
                placeholder="例如：League of Legends, VALORANT-Win64-Shipping, cs2, GenshinImpact"
              />
            </div>
          </section>
        </>
      )}
    </>
  );
};
