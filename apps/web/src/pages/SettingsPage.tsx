import React, { useEffect, useState } from 'react';
import {
  BatteryCharging,
  Bell,
  Check,
  Gamepad2,
  Laptop,
  Moon,
  Palette,
  Power,
  Shield,
  ShieldAlert,
  Sliders,
  Smartphone,
  Sparkles,
  Sun,
  Volume2,
  Zap,
} from 'lucide-react';
import type { UserSettings } from '@anti-eye/shared';
import {
  getAndroidEyeGuardPlugin,
  isCapacitorNative,
  type AndroidGuardHealth,
} from '../services/platform';
import { MD3_PALETTES, type ThemeMode, type ThemeSeedId } from '../theme/md3';

interface SettingsPageProps {
  settings: UserSettings;
  themeSeed: ThemeSeedId;
  themeMode: ThemeMode;
  isDesktop: boolean;
  autoLaunch: boolean;
  trayLowMemoryMode: boolean;
  onUpdateSettings: (patch: Partial<UserSettings>) => void;
  onChangeThemeSeed: (seed: ThemeSeedId) => void;
  onChangeThemeMode: (mode: ThemeMode) => void;
  onToggleAutoLaunch: (enabled: boolean) => void;
  onToggleTrayLowMemoryMode: (enabled: boolean) => void;
}

const PRESETS: Array<{
  id: string;
  name: string;
  desc: string;
  patch: Partial<UserSettings>;
}> = [
  {
    id: '20-20-20',
    name: '20-20-20 医学标准',
    desc: '20 分钟远眺 20 秒 · 推荐',
    patch: { workDurationSec: 1200, shortBreakSec: 20, longBreakSec: 300, cyclesPerLongBreak: 3 },
  },
  {
    id: 'pomodoro',
    name: '番茄护眼节奏',
    desc: '25 分钟休息 1 分钟',
    patch: { workDurationSec: 1500, shortBreakSec: 60, longBreakSec: 300, cyclesPerLongBreak: 3 },
  },
  {
    id: 'deep',
    name: '深度专注模式',
    desc: '40 分钟休息 2 分钟',
    patch: { workDurationSec: 2400, shortBreakSec: 120, longBreakSec: 420, cyclesPerLongBreak: 2 },
  },
  {
    id: 'demo',
    name: '快速体验 (1 分钟)',
    desc: '用于立即验证提醒效果',
    patch: { workDurationSec: 60, shortBreakSec: 10, longBreakSec: 20, cyclesPerLongBreak: 2 },
  },
];

export const SettingsPage: React.FC<SettingsPageProps> = ({
  settings,
  themeSeed,
  themeMode,
  isDesktop,
  autoLaunch,
  trayLowMemoryMode,
  onUpdateSettings,
  onChangeThemeSeed,
  onChangeThemeMode,
  onToggleAutoLaunch,
  onToggleTrayLowMemoryMode,
}) => {
  const isAndroid = isCapacitorNative();
  const [gameProcessText, setGameProcessText] = useState((settings.gameProcesses || []).join(', '));
  const [health, setHealth] = useState<AndroidGuardHealth | null>(null);

  useEffect(() => {
    setGameProcessText((settings.gameProcesses || []).join(', '));
  }, [settings.gameProcesses]);

  useEffect(() => {
    if (!isAndroid) return;
    const plugin = getAndroidEyeGuardPlugin();
    if (!plugin) return;
    const refresh = () => {
      Promise.resolve(plugin.getGuardHealth())
        .then((res) => setHealth(res))
        .catch(() => {});
    };
    refresh();
    const onVis = () => {
      if (!document.hidden) refresh();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [isAndroid]);

  const activePresetId = PRESETS.find(
    (p) =>
      p.patch.workDurationSec === settings.workDurationSec &&
      p.patch.shortBreakSec === settings.shortBreakSec,
  )?.id;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* 1. Android 专属后台常驻体检卡 */}
      {isAndroid && (
        <section className="md3-card">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
            <Smartphone size={18} color="var(--md-primary)" />
            <h3 className="md3-section-title">Android 后台守护与通知栏</h3>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="md3-list-item">
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <Bell size={18} color={health?.notificationsGranted ? 'var(--md-primary)' : 'var(--md-error)'} />
                <div>
                  <div style={{ fontWeight: 600, fontSize: 14 }}>
                    常驻通知与远眺提醒：{health?.notificationsGranted ? '已开启' : '未授权'}
                  </div>
                  <div className="md3-muted" style={{ fontSize: 12 }}>
                    下拉通知栏即可实时看倒计时，并直接点「立即远眺 / 暂停」
                  </div>
                </div>
              </div>
              {!health?.notificationsGranted && (
                <button
                  className="md3-btn md3-btn-tonal"
                  style={{ height: 34, padding: '0 14px', fontSize: 12.5 }}
                  onClick={() => getAndroidEyeGuardPlugin()?.openNotificationSettings()}
                >
                  去开启
                </button>
              )}
            </div>

            <div className="md3-list-item">
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <BatteryCharging
                  size={18}
                  color={health?.ignoringBatteryOptimizations ? 'var(--md-primary)' : 'var(--md-error)'}
                />
                <div>
                  <div style={{ fontWeight: 600, fontSize: 14 }}>
                    电池无限制保活：{health?.ignoringBatteryOptimizations ? '已放行' : '建议开启'}
                  </div>
                  <div className="md3-muted" style={{ fontSize: 12 }}>
                    防止系统切后台后清理护眼进程；同 Wi-Fi 下自动与电脑接力，出门 4G/5G 零网络耗电
                  </div>
                </div>
              </div>
              {!health?.ignoringBatteryOptimizations && (
                <button
                  className="md3-btn md3-btn-filled"
                  style={{ height: 34, padding: '0 14px', fontSize: 12.5 }}
                  onClick={() => getAndroidEyeGuardPlugin()?.openBatterySettings()}
                >
                  一键放行
                </button>
              )}
            </div>
          </div>
        </section>
      )}

      {/* 2. 零点击远眺与提醒体验 */}
      <section className="md3-card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
          <Sparkles size={18} color="var(--md-primary)" />
          <h3 className="md3-section-title">零点击远眺与提醒</h3>
        </div>

        <div className="md3-list-item">
          <div>
            <div style={{ fontWeight: 600, fontSize: 14 }}>到点自动开始远眺（0 点击）</div>
            <div className="md3-muted" style={{ fontSize: 12.5 }}>
              时间一到直接进入 20 秒倒计时，无需手动点按钮；结束自动收起并轻音/双震提示
            </div>
          </div>
          <label className="md3-switch">
            <input
              type="checkbox"
              checked={settings.autoStartRest}
              onChange={(e) => onUpdateSettings({ autoStartRest: e.target.checked })}
            />
            <span className="md3-switch-track">
              <span className="md3-switch-thumb" />
            </span>
          </label>
        </div>

        <div className="md3-list-item">
          <div>
            <div style={{ fontWeight: 600, fontSize: 14 }}>休息前 15 秒轻预告</div>
            <div className="md3-muted" style={{ fontSize: 12.5 }}>
              提前 15 秒温柔预告，正忙着打字或看视频时可一键推迟 5 分钟
            </div>
          </div>
          <label className="md3-switch">
            <input
              type="checkbox"
              checked={settings.preBreakWarnSec > 0}
              onChange={(e) => onUpdateSettings({ preBreakWarnSec: e.target.checked ? 15 : 0 })}
            />
            <span className="md3-switch-track">
              <span className="md3-switch-thumb" />
            </span>
          </label>
        </div>

        <div className="md3-list-item">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Volume2 size={18} color="var(--md-primary)" />
            <div>
              <div style={{ fontWeight: 600, fontSize: 14 }}>柔和风铃与结束震动</div>
              <div className="md3-muted" style={{ fontSize: 12.5 }}>
                Windows 播放柔和风铃，Android 远眺结束轻震两下，不用盯着屏幕倒数
              </div>
            </div>
          </div>
          <label className="md3-switch">
            <input
              type="checkbox"
              checked={settings.soundEnabled}
              onChange={(e) => onUpdateSettings({ soundEnabled: e.target.checked })}
            />
            <span className="md3-switch-track">
              <span className="md3-switch-thumb" />
            </span>
          </label>
        </div>

        <div className="md3-list-item">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            {settings.reminderMode === 'strict' ? (
              <ShieldAlert size={18} color="var(--md-error)" />
            ) : (
              <Shield size={18} color="var(--md-primary)" />
            )}
            <div>
              <div style={{ fontWeight: 600, fontSize: 14 }}>提醒强度</div>
              <div className="md3-muted" style={{ fontSize: 12.5 }}>
                {settings.reminderMode === 'strict'
                  ? '严格模式：休息期间需长按 2 秒才可紧急退出'
                  : '温和模式：允许随时推迟或提前结束'}
              </div>
            </div>
          </div>
          <div className="md3-segmented">
            <button
              className={`md3-seg-btn ${settings.reminderMode === 'gentle' ? 'active' : ''}`}
              onClick={() => onUpdateSettings({ reminderMode: 'gentle' })}
            >
              温和
            </button>
            <button
              className={`md3-seg-btn ${settings.reminderMode === 'strict' ? 'active' : ''}`}
              onClick={() => onUpdateSettings({ reminderMode: 'strict' })}
            >
              严格
            </button>
          </div>
        </div>

        <div className="md3-list-item" style={{ flexWrap: 'wrap', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Moon size={18} color="var(--md-primary)" />
            <div>
              <div style={{ fontWeight: 600, fontSize: 14 }}>夜间免打扰时段</div>
              <div className="md3-muted" style={{ fontSize: 12.5 }}>
                在设定时段内静默不弹提醒
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {settings.dndEnabled && (
              <>
                <input
                  type="time"
                  className="md3-input"
                  style={{ width: 102, height: 34, padding: '0 8px' }}
                  value={settings.dndStart}
                  onChange={(e) => onUpdateSettings({ dndStart: e.target.value })}
                />
                <span className="md3-muted">~</span>
                <input
                  type="time"
                  className="md3-input"
                  style={{ width: 102, height: 34, padding: '0 8px' }}
                  value={settings.dndEnd}
                  onChange={(e) => onUpdateSettings({ dndEnd: e.target.value })}
                />
              </>
            )}
            <label className="md3-switch">
              <input
                type="checkbox"
                checked={settings.dndEnabled}
                onChange={(e) => onUpdateSettings({ dndEnabled: e.target.checked })}
              />
              <span className="md3-switch-track">
                <span className="md3-switch-thumb" />
              </span>
            </label>
          </div>
        </div>
      </section>

      {/* 3. 护眼节奏预设与自定义时长 */}
      <section className="md3-card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
          <Sliders size={18} color="var(--md-primary)" />
          <h3 className="md3-section-title">护眼节奏</h3>
        </div>

        <div className="md3-grid-2" style={{ marginBottom: 16 }}>
          {PRESETS.map((preset) => {
            const active = activePresetId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => onUpdateSettings(preset.patch)}
                style={{
                  textAlign: 'left',
                  padding: '12px 14px',
                  borderRadius: 16,
                  border: active ? '2px solid var(--md-primary)' : '1px solid var(--md-outline-variant)',
                  background: active ? 'var(--md-primary-container)' : 'var(--md-surface-container)',
                  color: active ? 'var(--md-on-primary-container)' : 'var(--md-on-surface)',
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                }}
              >
                <div style={{ fontWeight: 700, fontSize: 13.5, display: 'flex', alignItems: 'center', gap: 6 }}>
                  {active && <Check size={14} />}
                  {preset.name}
                </div>
                <div style={{ fontSize: 12, opacity: 0.8 }}>{preset.desc}</div>
              </button>
            );
          })}
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13.5, marginBottom: 6 }}>
              <span>单轮用眼时长</span>
              <strong>{Math.round(settings.workDurationSec / 60)} 分钟</strong>
            </div>
            <input
              type="range"
              className="md3-slider"
              min={5}
              max={60}
              step={5}
              value={Math.max(5, Math.round(settings.workDurationSec / 60))}
              onChange={(e) => onUpdateSettings({ workDurationSec: Number(e.target.value) * 60 })}
            />
          </div>

          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13.5, marginBottom: 6 }}>
              <span>每次远眺时长</span>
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

          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13.5, marginBottom: 6 }}>
              <span>离开屏幕自然休息自动清零</span>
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
          </div>
        </div>
      </section>

      {/* 4. Windows 桌面端专属：系统托盘省内存与游戏防打扰（移动端严格隐藏） */}
      {isDesktop && (
        <section className="md3-card">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
            <Laptop size={18} color="var(--md-primary)" />
            <h3 className="md3-section-title">Windows 桌面端与游戏防打扰</h3>
          </div>

          <div className="md3-list-item">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <Power size={18} color="var(--md-primary)" />
              <div>
                <div style={{ fontWeight: 600, fontSize: 14 }}>开机静默启动到托盘</div>
                <div className="md3-muted" style={{ fontSize: 12.5 }}>
                  登录 Windows 后自动在右下角托盘静默守护，无需手动打开
                </div>
              </div>
            </div>
            <label className="md3-switch">
              <input
                type="checkbox"
                checked={autoLaunch}
                onChange={(e) => onToggleAutoLaunch(e.target.checked)}
              />
              <span className="md3-switch-track">
                <span className="md3-switch-thumb" />
              </span>
            </label>
          </div>

          <div className="md3-list-item">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <Zap size={18} color="var(--md-primary)" />
              <div>
                <div style={{ fontWeight: 600, fontSize: 14 }}>托盘极致省内存模式</div>
                <div className="md3-muted" style={{ fontSize: 12.5 }}>
                  关闭主窗口后自动销毁网页渲染进程，后台挂机仅占极低内存
                </div>
              </div>
            </div>
            <label className="md3-switch">
              <input
                type="checkbox"
                checked={trayLowMemoryMode}
                onChange={(e) => onToggleTrayLowMemoryMode(e.target.checked)}
              />
              <span className="md3-switch-track">
                <span className="md3-switch-thumb" />
              </span>
            </label>
          </div>

          <div className="md3-list-item">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <Gamepad2 size={18} color="var(--md-primary)" />
              <div>
                <div style={{ fontWeight: 600, fontSize: 14 }}>全屏 / 游戏自动防打扰</div>
                <div className="md3-muted" style={{ fontSize: 12.5 }}>
                  自动识别全屏游戏与常见游戏进程，局内绝不弹窗，一局结束后延迟 {settings.gameResumeDelaySec} 秒再提示
                </div>
              </div>
            </div>
            <label className="md3-switch">
              <input
                type="checkbox"
                checked={settings.gameModeAutoDetect}
                onChange={(e) => onUpdateSettings({ gameModeAutoDetect: e.target.checked })}
              />
              <span className="md3-switch-track">
                <span className="md3-switch-thumb" />
              </span>
            </label>
          </div>

          {settings.gameModeAutoDetect && (
            <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
              <label className="md3-muted" style={{ fontSize: 12.5 }}>
                自定义游戏进程名（逗号分隔，不含 .exe）
              </label>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  type="text"
                  className="md3-input"
                  value={gameProcessText}
                  onChange={(e) => setGameProcessText(e.target.value)}
                  placeholder="例如：cs2, valorant, genshinimpact, dota2"
                />
                <button
                  className="md3-btn md3-btn-tonal"
                  style={{ height: 40, flexShrink: 0 }}
                  onClick={() => {
                    const list = gameProcessText
                      .split(/[,，\n]/)
                      .map((s) => s.trim().toLowerCase().replace(/\.exe$/i, ''))
                      .filter(Boolean);
                    onUpdateSettings({ gameProcesses: list });
                  }}
                >
                  保存
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {/* 5. 外观与 Material You 主题 */}
      <section className="md3-card">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14, flexWrap: 'wrap', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Palette size={18} color="var(--md-primary)" />
            <h3 className="md3-section-title">外观与主题色</h3>
          </div>

          <div className="md3-segmented">
            {([
              { id: 'light', label: '浅色', icon: Sun },
              { id: 'system', label: '自动', icon: Sparkles },
              { id: 'dark', label: '深色', icon: Moon },
            ] as const).map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                className={`md3-seg-btn ${themeMode === id ? 'active' : ''}`}
                onClick={() => onChangeThemeMode(id)}
              >
                <Icon size={13} />
                {label}
              </button>
            ))}
          </div>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
          {Object.values(MD3_PALETTES).map((p) => {
            const selected = themeSeed === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => onChangeThemeSeed(p.id)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  padding: '8px 14px',
                  borderRadius: 999,
                  border: selected ? '2px solid var(--md-primary)' : '1px solid var(--md-outline-variant)',
                  background: selected ? 'var(--md-primary-container)' : 'var(--md-surface-container)',
                  color: selected ? 'var(--md-on-primary-container)' : 'var(--md-on-surface)',
                  cursor: 'pointer',
                  fontWeight: selected ? 700 : 500,
                  fontSize: 13,
                }}
              >
                <span
                  style={{
                    width: 14,
                    height: 14,
                    borderRadius: '50%',
                    background: p.swatch,
                    display: 'inline-block',
                  }}
                />
                {p.name}
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
};
