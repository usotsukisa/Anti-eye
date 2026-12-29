import React, { useEffect, useMemo, useRef, useState } from 'react';
import { computeCountdown, type BreakActionType, type UserSettings } from '@anti-eye/shared';
import { BreakOverlay } from './components/BreakOverlay';
import { NavigationShell, type NavTab } from './components/NavigationShell';
import { DashboardPage } from './pages/DashboardPage';
import { SettingsPage } from './pages/SettingsPage';
import { playChime } from './services/audio';
import {
  AntiEyeController,
  checkAppUpdate,
  isElectronDesktop,
  type AppSnapshot,
  type AppUpdateInfo,
} from './services/platform';
import { applyMd3Theme, type ThemeMode, type ThemeSeedId } from './theme/md3';

const STORAGE_THEME_SEED = 'anti_eye_theme_seed';
const STORAGE_THEME_MODE = 'anti_eye_theme_mode';

function isOverlayWindowMode(): boolean {
  if (typeof window === 'undefined') return false;
  return new URLSearchParams(window.location.search).get('mode') === 'overlay';
}

export const App: React.FC = () => {
  const overlayOnly = useMemo(() => isOverlayWindowMode(), []);
  const isDesktop = useMemo(() => isElectronDesktop(), []);

  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [themeSeed, setThemeSeed] = useState<ThemeSeedId>(
    () => (localStorage.getItem(STORAGE_THEME_SEED) as ThemeSeedId) || 'sage',
  );
  const [themeMode, setThemeMode] = useState<ThemeMode>(
    () => (localStorage.getItem(STORAGE_THEME_MODE) as ThemeMode) || 'system',
  );

  const controllerRef = useRef<AntiEyeController | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = new AntiEyeController();
  }
  const [snapshot, setSnapshot] = useState<AppSnapshot>(() => controllerRef.current!.getSnapshot());
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [updateInfo, setUpdateInfo] = useState<AppUpdateInfo | null>(null);

  // 1. 应用 MD3 主题变量
  useEffect(() => {
    applyMd3Theme(themeSeed, themeMode);
    localStorage.setItem(STORAGE_THEME_SEED, themeSeed);
    localStorage.setItem(STORAGE_THEME_MODE, themeMode);

    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    const onChange = () => {
      if (themeMode === 'system') applyMd3Theme(themeSeed, 'system');
    };
    mq?.addEventListener?.('change', onChange);
    return () => mq?.removeEventListener?.('change', onChange);
  }, [themeSeed, themeMode]);

  // 2. 独立全屏休息弹窗模式标记
  useEffect(() => {
    if (overlayOnly) {
      document.body.classList.add('overlay-window');
      return () => document.body.classList.remove('overlay-window');
    }
  }, [overlayOnly]);

  // 3. 启动统一跨端控制器（Electron IPC / Android 原生 / 本地预览）
  useEffect(() => {
    const ctrl = controllerRef.current!;
    const unsubState = ctrl.subscribe((next) => {
      setSnapshot(next);
      setNowMs(Date.now());
    });
    const unsubSound = ctrl.onSoundCue((kind) => {
      if (ctrl.getSnapshot().settings.soundEnabled) {
        playChime(kind);
      }
    });
    ctrl.start().catch(() => {});
    return () => {
      unsubState();
      unsubSound();
      ctrl.destroy();
    };
  }, []);

  // 4. 仅在页面可见时驱动每秒倒计时刷新（切后台零多余重渲染）
  useEffect(() => {
    let timer: number | null = null;
    const syncTimer = () => {
      if (timer) {
        window.clearInterval(timer);
        timer = null;
      }
      if (!document.hidden) {
        setNowMs(Date.now());
        timer = window.setInterval(() => setNowMs(Date.now()), 500);
      }
    };
    syncTimer();
    document.addEventListener('visibilitychange', syncTimer);
    return () => {
      document.removeEventListener('visibilitychange', syncTimer);
      if (timer) window.clearInterval(timer);
    };
  }, []);

  // 5. 启动 6 秒后静默检查一次更新（有新版时在「设置」标签显示小红点，失败完全静默）
  useEffect(() => {
    if (overlayOnly) return;
    const t = window.setTimeout(() => {
      checkAppUpdate()
        .then((info) => {
          if (info?.hasUpdate) setUpdateInfo(info);
        })
        .catch(() => {});
    }, 6000);
    return () => window.clearTimeout(t);
  }, [overlayOnly]);

  const handleAction = (action: BreakActionType, snoozeSec?: number) => {
    controllerRef.current?.performAction(action, snoozeSec).catch(() => {});
  };

  const handleUpdateSettings = (patch: Partial<UserSettings>) => {
    controllerRef.current?.updateSettings(patch).catch(() => {});
  };

  const { state, settings, desktop, lanSync } = snapshot;
  const { remainingMs, progress } = computeCountdown(state, settings, nowMs);

  // Windows 独立全屏/居中休息提醒窗口
  if (overlayOnly) {
    return (
      <BreakOverlay
        state={state}
        settings={settings}
        remainingMs={remainingMs}
        afterGame={state.afterGame}
        onAction={handleAction}
      />
    );
  }

  // 主界面内嵌浮层：非桌面或正在手动/自动远眺时，直接呈现沉浸式呼吸引导
  const showInlineOverlay =
    !isDesktop && (state.phase === 'BREAK_DUE' || state.phase === 'RESTING');

  return (
    <>
      <NavigationShell
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        peer={state.peer}
        hasUpdate={Boolean(updateInfo?.hasUpdate)}
        onQuickRest={() => handleAction('start_rest')}
      >
        {activeTab === 'dashboard' ? (
          <DashboardPage
            state={state}
            settings={settings}
            remainingMs={remainingMs}
            progress={progress}
            isDesktop={isDesktop}
            manualGameMode={desktop.manualGameMode}
            onToggleManualGameMode={(en) => controllerRef.current?.setManualGameMode(en)}
            onAction={handleAction}
          />
        ) : (
          <SettingsPage
            settings={settings}
            peer={state.peer}
            lanSync={lanSync}
            themeSeed={themeSeed}
            themeMode={themeMode}
            isDesktop={isDesktop}
            autoLaunch={desktop.autoLaunch}
            trayLowMemoryMode={desktop.trayLowMemoryMode}
            initialUpdateInfo={updateInfo}
            onUpdateChecked={setUpdateInfo}
            onUpdateSettings={handleUpdateSettings}
            onChangeThemeSeed={setThemeSeed}
            onChangeThemeMode={setThemeMode}
            onToggleAutoLaunch={(en) => controllerRef.current?.setAutoLaunch(en)}
            onToggleTrayLowMemoryMode={(en) => controllerRef.current?.setTrayLowMemoryMode(en)}
            onSetManualPeerIp={(ip) => controllerRef.current?.setManualPeerIp(ip)}
            onPingLanSync={() => controllerRef.current?.pingLanSync()}
          />
        )}
      </NavigationShell>

      {showInlineOverlay && (
        <BreakOverlay
          state={state}
          settings={settings}
          remainingMs={remainingMs}
          afterGame={state.afterGame}
          onAction={handleAction}
        />
      )}
    </>
  );
};
