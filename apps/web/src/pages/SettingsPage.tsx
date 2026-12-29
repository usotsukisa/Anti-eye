import React, { useEffect, useState } from 'react';
import {
  BatteryCharging,
  Bell,
  Check,
  Download,
  ExternalLink,
  Gamepad2,
  Laptop,
  MessageCircle,
  Moon,
  Palette,
  Power,
  RefreshCw,
  Shield,
  ShieldAlert,
  Sliders,
  Smartphone,
  Sparkles,
  Sun,
  Volume2,
  Wifi,
  Zap,
} from 'lucide-react';
import type { PeerInfo, UserSettings } from '@anti-eye/shared';
import { playChime } from '../services/audio';
import {
  checkAppUpdate,
  downloadAndInstallAppUpdate,
  getAndroidEyeGuardPlugin,
  getAppVersion,
  isCapacitorNative,
  openExternalUrl,
  subscribeUpdateProgress,
  type AndroidGuardHealth,
  type AppUpdateInfo,
  type AppUpdateProgress,
  type LanSyncStatus,
} from '../services/platform';
import { MD3_PALETTES, type ThemeMode, type ThemeSeedId } from '../theme/md3';

interface SettingsPageProps {
  settings: UserSettings;
  peer: PeerInfo | null;
  lanSync: LanSyncStatus;
  themeSeed: ThemeSeedId;
  themeMode: ThemeMode;
  isDesktop: boolean;
  autoLaunch: boolean;
  trayLowMemoryMode: boolean;
  initialUpdateInfo?: AppUpdateInfo | null;
  onUpdateChecked?: (info: AppUpdateInfo) => void;
  onUpdateSettings: (patch: Partial<UserSettings>) => void;
  onChangeThemeSeed: (seed: ThemeSeedId) => void;
  onChangeThemeMode: (mode: ThemeMode) => void;
  onToggleAutoLaunch: (enabled: boolean) => void;
  onToggleTrayLowMemoryMode: (enabled: boolean) => void;
  onSetManualPeerIp: (ip: string) => void;
  onPingLanSync: () => void;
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

const Md3Switch: React.FC<{ checked: boolean; onChange: (next: boolean) => void; label: string }> = ({
  checked,
  onChange,
  label,
}) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    className={`md3-switch ${checked ? 'checked' : ''}`}
    onClick={() => onChange(!checked)}
  />
);

export const SettingsPage: React.FC<SettingsPageProps> = ({
  settings,
  peer,
  lanSync,
  themeSeed,
  themeMode,
  isDesktop,
  autoLaunch,
  trayLowMemoryMode,
  initialUpdateInfo = null,
  onUpdateChecked,
  onUpdateSettings,
  onChangeThemeSeed,
  onChangeThemeMode,
  onToggleAutoLaunch,
  onToggleTrayLowMemoryMode,
  onSetManualPeerIp,
  onPingLanSync,
}) => {
  const isAndroid = isCapacitorNative();
  const [gameProcessText, setGameProcessText] = useState((settings.gameProcesses || []).join(', '));
  const [manualPeerInput, setManualPeerInput] = useState(lanSync.manualPeerIp || '');
  const [syncPinged, setSyncPinged] = useState(false);
  const [health, setHealth] = useState<AndroidGuardHealth | null>(null);
  const [appVersion, setAppVersion] = useState<string>('2.2.1');
  const [updateInfo, setUpdateInfo] = useState<AppUpdateInfo | null>(initialUpdateInfo);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateProgress, setUpdateProgress] = useState<AppUpdateProgress | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);

  useEffect(() => {
    setManualPeerInput(lanSync.manualPeerIp || '');
  }, [lanSync.manualPeerIp]);

  const peerConnected = Boolean(peer && Date.now() - peer.lastSeenMs < 45_000);

  useEffect(() => {
    if (initialUpdateInfo) setUpdateInfo(initialUpdateInfo);
  }, [initialUpdateInfo]);

  useEffect(() => {
    getAppVersion().then((v) => setAppVersion(v)).catch(() => {});
    return subscribeUpdateProgress((ev) => {
      setUpdateProgress(ev);
      if (ev.status === 'error' && ev.message) {
        setUpdateError(ev.message);
      }
    });
  }, []);

  const handleCheckUpdate = async () => {
    setCheckingUpdate(true);
    setUpdateError(null);
    setUpdateProgress(null);
    try {
      const info = await checkAppUpdate();
      setUpdateInfo(info);
      onUpdateChecked?.(info);
      if (info.error) setUpdateError(info.error);
    } catch (err) {
      setUpdateError(err instanceof Error ? err.message : '检查更新失败，请稍后重试');
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleInstallUpdate = async () => {
    if (!updateInfo?.downloadUrl || !updateInfo?.assetName) return;
    setUpdateError(null);
    const res = await downloadAndInstallAppUpdate(updateInfo.downloadUrl, updateInfo.assetName);
    if (!res.ok) {
      setUpdateError(res.error || '更新启动失败，请重试或前往浏览器下载');
      setUpdateProgress(null);
    }
  };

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

  const handleTestSound = () => {
    if (window.antiEyeDesktop?.testSound) {
      window.antiEyeDesktop.testSound().catch(() => {});
      return;
    }
    const androidPlugin = getAndroidEyeGuardPlugin();
    if (androidPlugin?.testSound) {
      Promise.resolve(androidPlugin.testSound()).catch(() => {});
      return;
    }
    playChime('break_due');
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* 1. Android 专属后台常驻体检卡 */}
      {isAndroid && (
        <section className="md3-card">
          <div className="md3-card-header">
            <div className="md3-card-title">
              <Smartphone size={18} color="var(--md-primary)" />
              Android 后台守护与通知栏
            </div>
          </div>

          <div className="setting-row">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <Bell size={18} color={health?.notificationsGranted ? 'var(--md-primary)' : 'var(--md-error)'} />
              <div>
                <div style={{ fontWeight: 600, fontSize: 14 }}>
                  常驻通知与远眺提醒：{health?.notificationsGranted ? '已开启' : '未授权'}
                </div>
                <div className="md3-muted">
                  下拉通知栏即可实时看倒计时，并直接点「立即远眺 / 暂停」
                </div>
              </div>
            </div>
            {!health?.notificationsGranted && (
              <button
                className="md3-btn md3-btn-tonal"
                style={{ height: 36, padding: '0 14px', fontSize: 13 }}
                onClick={() => getAndroidEyeGuardPlugin()?.openNotificationSettings()}
              >
                去开启
              </button>
            )}
          </div>

          <div className="setting-row">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <MessageCircle
                size={18}
                color={health?.overlayGranted ? 'var(--md-primary)' : 'var(--md-error)'}
              />
              <div>
                <div style={{ fontWeight: 600, fontSize: 14 }}>
                  15 秒预告悬浮气泡：{health?.overlayGranted ? '已开启' : '需授权悬浮窗'}
                </div>
                <div className="md3-muted">
                  休息前 15 秒在屏幕顶部弹出可拖拽小气泡，刷视频/聊天时可一键推迟 5 分钟
                </div>
              </div>
            </div>
            {health?.overlayGranted ? (
              <button
                type="button"
                className="md3-btn md3-btn-tonal"
                style={{ height: 36, padding: '0 14px', fontSize: 13 }}
                onClick={() => getAndroidEyeGuardPlugin()?.previewBubble()}
              >
                预览气泡
              </button>
            ) : (
              <button
                type="button"
                className="md3-btn md3-btn-filled"
                style={{ height: 36, padding: '0 14px', fontSize: 13 }}
                onClick={() => getAndroidEyeGuardPlugin()?.openOverlaySettings()}
              >
                去开启
              </button>
            )}
          </div>

          <div className="setting-row">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <BatteryCharging
                size={18}
                color={health?.ignoringBatteryOptimizations ? 'var(--md-primary)' : 'var(--md-error)'}
              />
              <div>
                <div style={{ fontWeight: 600, fontSize: 14 }}>
                  电池无限制保活：{health?.ignoringBatteryOptimizations ? '已放行' : '建议开启'}
                </div>
                <div className="md3-muted">
                  防止切后台后被系统清理；同 Wi-Fi 下自动与电脑接力，出门 4G/5G 零网络耗电
                </div>
              </div>
            </div>
            {!health?.ignoringBatteryOptimizations && (
              <button
                className="md3-btn md3-btn-filled"
                style={{ height: 36, padding: '0 14px', fontSize: 13 }}
                onClick={() => getAndroidEyeGuardPlugin()?.openBatterySettings()}
              >
                一键放行
              </button>
            )}
          </div>
        </section>
      )}

      {/* 2. 零点击远眺与提醒体验 */}
      <section className="md3-card">
        <div className="md3-card-header">
          <div className="md3-card-title">
            <Sparkles size={18} color="var(--md-primary)" />
            零点击远眺与提醒
          </div>
        </div>

        <div className="setting-row">
          <div>
            <div style={{ fontWeight: 600, fontSize: 14 }}>到点自动开始远眺（0 点击）</div>
            <div className="md3-muted">
              时间一到直接进入 20 秒倒计时，无需手动点按钮；结束自动收起并轻音/双震提示
            </div>
          </div>
          <Md3Switch
            label="到点自动开始远眺"
            checked={settings.autoStartRest}
            onChange={(next) => onUpdateSettings({ autoStartRest: next })}
          />
        </div>

        <div className="setting-row">
          <div>
            <div style={{ fontWeight: 600, fontSize: 14 }}>休息前 15 秒轻预告</div>
            <div className="md3-muted">
              {isAndroid
                ? '提前 15 秒以悬浮气泡形式温柔预告（需上方开启悬浮窗），正忙时可一键推迟 5 分钟'
                : '提前 15 秒温柔预告并轻铃提示，正忙着打字或看视频时可顺手推迟'}
            </div>
          </div>
          <Md3Switch
            label="休息前 15 秒轻预告"
            checked={settings.preBreakWarnSec > 0}
            onChange={(next) => onUpdateSettings({ preBreakWarnSec: next ? 15 : 0 })}
          />
        </div>

        <div className="setting-row">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Volume2 size={18} color="var(--md-primary)" />
            <div>
              <div style={{ fontWeight: 600, fontSize: 14 }}>柔和风铃与结束震动</div>
              <div className="md3-muted">
                开始远眺播放风铃，结束时双音回响 + 手机轻震两下，不用盯着屏幕倒数
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <button
              type="button"
              className="md3-btn md3-btn-tonal"
              style={{ height: 34, padding: '0 14px', fontSize: 12.5 }}
              onClick={handleTestSound}
            >
              试听
            </button>
            <Md3Switch
              label="柔和风铃与结束震动"
              checked={settings.soundEnabled}
              onChange={(next) => onUpdateSettings({ soundEnabled: next })}
            />
          </div>
        </div>

        <div className="setting-row">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            {settings.reminderMode === 'strict' ? (
              <ShieldAlert size={18} color="var(--md-error)" />
            ) : (
              <Shield size={18} color="var(--md-primary)" />
            )}
            <div>
              <div style={{ fontWeight: 600, fontSize: 14 }}>提醒强度</div>
              <div className="md3-muted">
                {settings.reminderMode === 'strict'
                  ? '严格模式：休息期间需长按 2 秒才可紧急退出'
                  : '温和模式：允许随时推迟或提前结束'}
              </div>
            </div>
          </div>
          <div className="md3-segmented">
            <button
              type="button"
              className={settings.reminderMode === 'gentle' ? 'active' : ''}
              onClick={() => onUpdateSettings({ reminderMode: 'gentle' })}
            >
              温和
            </button>
            <button
              type="button"
              className={settings.reminderMode === 'strict' ? 'active' : ''}
              onClick={() => onUpdateSettings({ reminderMode: 'strict' })}
            >
              严格
            </button>
          </div>
        </div>

        <div className="setting-row">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Moon size={18} color="var(--md-primary)" />
            <div>
              <div style={{ fontWeight: 600, fontSize: 14 }}>夜间免打扰时段</div>
              <div className="md3-muted">在设定时段内静默不弹提醒</div>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {settings.dndEnabled && (
              <>
                <input
                  type="time"
                  className="md3-input"
                  style={{ width: 106, height: 36, padding: '0 10px', fontSize: 13.5 }}
                  value={settings.dndStart}
                  onChange={(e) => onUpdateSettings({ dndStart: e.target.value })}
                />
                <span className="md3-muted">~</span>
                <input
                  type="time"
                  className="md3-input"
                  style={{ width: 106, height: 36, padding: '0 10px', fontSize: 13.5 }}
                  value={settings.dndEnd}
                  onChange={(e) => onUpdateSettings({ dndEnd: e.target.value })}
                />
              </>
            )}
            <Md3Switch
              label="夜间免打扰时段"
              checked={settings.dndEnabled}
              onChange={(next) => onUpdateSettings({ dndEnabled: next })}
            />
          </div>
        </div>
      </section>

      {/* 3. 护眼节奏预设与自定义时长 */}
      <section className="md3-card">
        <div className="md3-card-header">
          <div className="md3-card-title">
            <Sliders size={18} color="var(--md-primary)" />
            护眼节奏
          </div>
        </div>

        <div className="grid-2" style={{ marginBottom: 18 }}>
          {PRESETS.map((preset) => {
            const active = activePresetId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                className={`swatch-btn ${active ? 'active' : ''}`}
                style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 4 }}
                onClick={() => onUpdateSettings(preset.patch)}
              >
                <div style={{ fontWeight: 700, fontSize: 13.5, display: 'flex', alignItems: 'center', gap: 6 }}>
                  {active && <Check size={14} />}
                  {preset.name}
                </div>
                <div className="md3-muted" style={{ fontSize: 12 }}>
                  {preset.desc}
                </div>
              </button>
            );
          })}
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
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
          <div className="md3-card-header">
            <div className="md3-card-title">
              <Laptop size={18} color="var(--md-primary)" />
              Windows 桌面端与游戏防打扰
            </div>
          </div>

          <div className="setting-row">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <Power size={18} color="var(--md-primary)" />
              <div>
                <div style={{ fontWeight: 600, fontSize: 14 }}>开机静默启动到托盘</div>
                <div className="md3-muted">
                  登录 Windows 后自动在右下角托盘静默守护，无需手动打开
                </div>
              </div>
            </div>
            <Md3Switch
              label="开机静默启动到托盘"
              checked={autoLaunch}
              onChange={onToggleAutoLaunch}
            />
          </div>

          <div className="setting-row">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <Zap size={18} color="var(--md-primary)" />
              <div>
                <div style={{ fontWeight: 600, fontSize: 14 }}>托盘极致省内存模式</div>
                <div className="md3-muted">
                  关闭主窗口后自动销毁网页渲染进程，后台挂机仅占极低内存
                </div>
              </div>
            </div>
            <Md3Switch
              label="托盘极致省内存模式"
              checked={trayLowMemoryMode}
              onChange={onToggleTrayLowMemoryMode}
            />
          </div>

          <div className="setting-row">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <Gamepad2 size={18} color="var(--md-primary)" />
              <div>
                <div style={{ fontWeight: 600, fontSize: 14 }}>全屏 / 游戏自动防打扰</div>
                <div className="md3-muted">
                  自动识别全屏游戏与常见游戏进程，局内绝不弹窗，一局结束后延迟 {settings.gameResumeDelaySec} 秒再提示
                </div>
              </div>
            </div>
            <Md3Switch
              label="全屏 / 游戏自动防打扰"
              checked={settings.gameModeAutoDetect}
              onChange={(next) => onUpdateSettings({ gameModeAutoDetect: next })}
            />
          </div>

          {settings.gameModeAutoDetect && (
            <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 6 }}>
              <label className="md3-muted">自定义游戏进程名（逗号分隔，不含 .exe）</label>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  type="text"
                  className="md3-input"
                  style={{ height: 42 }}
                  value={gameProcessText}
                  onChange={(e) => setGameProcessText(e.target.value)}
                  placeholder="例如：cs2, valorant, genshinimpact, dota2"
                />
                <button
                  type="button"
                  className="md3-btn md3-btn-tonal"
                  style={{ height: 42, flexShrink: 0 }}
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
        <div className="md3-card-header" style={{ flexWrap: 'wrap' }}>
          <div className="md3-card-title">
            <Palette size={18} color="var(--md-primary)" />
            外观与主题色
          </div>

          <div className="md3-segmented">
            {([
              { id: 'light', label: '浅色', icon: Sun },
              { id: 'system', label: '自动', icon: Sparkles },
              { id: 'dark', label: '深色', icon: Moon },
            ] as const).map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                className={themeMode === id ? 'active' : ''}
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
                className={`theme-pill ${selected ? 'active' : ''}`}
                onClick={() => onChangeThemeSeed(p.id)}
              >
                <span className="swatch-circle" style={{ width: 15, height: 15, background: p.swatch }} />
                {p.name}
              </button>
            );
          })}
        </div>
      </section>

      {/* 5.5 局域网双端同步状态（自动绕过 Clash/VPN 代理，支持可选对端 IP 兜底） */}
      <section className="md3-card">
        <div className="md3-card-header">
          <div className="md3-card-title">
            <Wifi size={18} color="var(--md-primary)" />
            局域网双端同步
          </div>
          <span className={`md3-chip ${peerConnected ? 'md3-chip-active' : ''}`}>
            {peerConnected && peer ? `已同步 · ${peer.deviceName}` : '等待同 Wi-Fi 设备'}
          </span>
        </div>

        <div className="setting-row">
          <div>
            <div style={{ fontWeight: 600, fontSize: 14 }}>
              本机局域网 IP：{lanSync.localIps.length > 0 ? lanSync.localIps.join(' / ') : '未检测到'}
            </div>
            <div className="md3-muted">
              {peerConnected && peer
                ? `已直连对端${lanSync.peerIp ? ` (${lanSync.peerIp})` : ''}，自动同步倒计时、长短休与完成状态`
                : '已自动绕过 Clash/VPN 虚拟网卡直走物理 Wi-Fi；同路由器下双端均升级后秒连'}
            </div>
          </div>
          <button
            type="button"
            className="md3-btn md3-btn-tonal"
            style={{ height: 36, padding: '0 14px', fontSize: 13 }}
            onClick={() => {
              onPingLanSync();
              setSyncPinged(true);
              window.setTimeout(() => setSyncPinged(false), 1800);
            }}
          >
            <RefreshCw size={14} />
            {syncPinged ? '已发送探测' : '立即同步'}
          </button>
        </div>

        <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
          <label className="md3-muted">
            对端固定 IP（一般留空即可；仅当路由器屏蔽局域网广播时填入另一台设备的 IP）
          </label>
          <div style={{ display: 'flex', gap: 8 }}>
            <input
              type="text"
              className="md3-input"
              style={{ height: 40 }}
              value={manualPeerInput}
              onChange={(e) => setManualPeerInput(e.target.value)}
              placeholder={isDesktop ? '例如手机局域网 IP：192.168.5.xx' : '例如电脑局域网 IP：192.168.5.15'}
            />
            <button
              type="button"
              className="md3-btn md3-btn-tonal"
              style={{ height: 40, flexShrink: 0 }}
              onClick={() => onSetManualPeerIp(manualPeerInput)}
            >
              保存
            </button>
          </div>
        </div>
      </section>

      {/* 6. 关于与版本更新（直连 GitHub Releases 一键更新） */}
      <section className="md3-card">
        <div className="md3-card-header">
          <div className="md3-card-title">
            <Download size={18} color="var(--md-primary)" />
            关于与版本更新
          </div>
          <span className="md3-chip">v{appVersion}</span>
        </div>

        <div className="setting-row">
          <div>
            <div style={{ fontWeight: 600, fontSize: 14 }}>
              {updateInfo?.hasUpdate
                ? `发现新版本 v${updateInfo.latestVersion}`
                : updateInfo && !updateInfo.error
                  ? '当前已是最新版本'
                  : '远眺 · FarLook'}
            </div>
            <div className="md3-muted">
              {updateInfo?.hasUpdate
                ? isAndroid
                  ? '下载后自动拉起系统安装器覆盖升级，权限全部保留'
                  : '下载后自动启动一键静默覆盖安装并重启'
                : '通过 GitHub Releases 自动检查并下载双端新版'}
            </div>
          </div>
          <button
            type="button"
            className="md3-btn md3-btn-tonal"
            style={{ height: 36, padding: '0 14px', fontSize: 13 }}
            disabled={checkingUpdate || updateProgress?.status === 'downloading' || updateProgress?.status === 'installing'}
            onClick={handleCheckUpdate}
          >
            <RefreshCw size={14} />
            {checkingUpdate ? '检查中…' : '检查更新'}
          </button>
        </div>

        {updateInfo?.hasUpdate && (
          <div className="md3-card-primary-soft" style={{ marginTop: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <div style={{ fontWeight: 700, fontSize: 14.5 }}>
                远眺 · FarLook v{updateInfo.latestVersion}
                {updateInfo.assetSize > 0 && (
                  <span style={{ fontWeight: 500, opacity: 0.85, marginLeft: 8, fontSize: 12.5 }}>
                    {(updateInfo.assetSize / 1024 / 1024).toFixed(1)} MB
                  </span>
                )}
              </div>
            </div>

            {updateInfo.releaseNotes && (
              <div
                style={{
                  marginTop: 8,
                  fontSize: 12.5,
                  lineHeight: 1.55,
                  whiteSpace: 'pre-wrap',
                  maxHeight: 120,
                  overflowY: 'auto',
                  opacity: 0.9,
                }}
              >
                {updateInfo.releaseNotes}
              </div>
            )}

            {updateProgress && (updateProgress.status === 'downloading' || updateProgress.status === 'installing') && (
              <div style={{ marginTop: 12 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 6 }}>
                  <span>
                    {updateProgress.status === 'installing'
                      ? updateProgress.message || '正在启动安装程序…'
                      : `正在下载更新… ${updateProgress.percent}%`}
                  </span>
                  {updateProgress.totalBytes > 0 && (
                    <span>
                      {(updateProgress.downloadedBytes / 1024 / 1024).toFixed(1)} /{' '}
                      {(updateProgress.totalBytes / 1024 / 1024).toFixed(1)} MB
                    </span>
                  )}
                </div>
                <div
                  style={{
                    height: 8,
                    borderRadius: 99,
                    background: 'color-mix(in srgb, var(--md-primary) 20%, transparent)',
                    overflow: 'hidden',
                  }}
                >
                  <div
                    style={{
                      width: `${updateProgress.percent}%`,
                      height: '100%',
                      borderRadius: 99,
                      background: 'var(--md-primary)',
                      transition: 'width 180ms ease',
                    }}
                  />
                </div>
              </div>
            )}

            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 12, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="md3-btn md3-btn-filled"
                style={{ height: 38, padding: '0 18px', fontSize: 13.5 }}
                disabled={updateProgress?.status === 'downloading' || updateProgress?.status === 'installing'}
                onClick={handleInstallUpdate}
              >
                <Download size={15} />
                {updateProgress?.status === 'downloading'
                  ? `下载中 ${updateProgress.percent}%`
                  : updateProgress?.status === 'installing'
                    ? '正在安装…'
                    : '一键下载并更新'}
              </button>
              <button
                type="button"
                className="md3-btn md3-btn-text"
                style={{ height: 38, fontSize: 13 }}
                onClick={() => openExternalUrl(updateInfo.htmlUrl)}
              >
                <ExternalLink size={14} />
                浏览器打开
              </button>
            </div>
          </div>
        )}

        {updateError && (
          <div style={{ marginTop: 10, fontSize: 12.5, color: 'var(--md-error)', lineHeight: 1.5 }}>
            {updateError}
          </div>
        )}
      </section>
    </div>
  );
};
