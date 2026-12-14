import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BreakActionType,
  DEFAULT_SETTINGS,
  DevicePresence,
  EyeStateSnapshot,
  StatsSummary,
  UserSettings,
  computeCountdown,
  createInitialState,
} from '@anti-eye/shared';
import { BreakOverlay } from './components/BreakOverlay';
import { NavTab, NavigationShell } from './components/NavigationShell';
import { QRConnectModal } from './components/QRConnectModal';
import { formatMmSs, getPhaseMeta } from './components/TimerRing';
import { DashboardPage } from './pages/DashboardPage';
import { DevicesPage } from './pages/DevicesPage';
import { SettingsPage } from './pages/SettingsPage';
import { StatsPage } from './pages/StatsPage';
import { playChime } from './services/audio';
import {
  LocalClientConfig,
  isCapacitorNative,
  loadClientConfig,
  requestBrowserNotificationPermission,
  saveClientConfig,
  showNativeBreakNotification,
  startPlatformActivityWatcher,
} from './services/platform';
import { AntiEyeSyncClient, ConnectionStatus } from './services/syncClient';
import { ThemeMode, ThemeSeedId, applyMd3Theme } from './theme/md3';

const THEME_STORAGE_KEY = 'anti_eye_theme_v1';

function loadSavedTheme(): { seed: ThemeSeedId; mode: ThemeMode } {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { seed?: ThemeSeedId; mode?: ThemeMode };
      return {
        seed: parsed.seed ?? 'sage',
        mode: parsed.mode ?? 'system',
      };
    }
  } catch {
    // ignore
  }
  return { seed: 'sage', mode: 'system' };
}

export const App: React.FC = () => {
  const overlaySeed = useMemo(() => {
    const params = new URLSearchParams(window.location.search);
    return {
      isOverlay: params.get('mode') === 'overlay',
      phase: (params.get('phase') as EyeStateSnapshot['phase'] | null) ?? null,
      breakType: (params.get('breakType') as 'short' | 'long' | null) ?? null,
      reminderMode: (params.get('reminderMode') as 'gentle' | 'strict' | null) ?? null,
      afterGame: params.get('afterGame') === '1',
    };
  }, []);
  const isOverlayWindow = overlaySeed.isOverlay;

  const [config, setConfig] = useState<LocalClientConfig>(() => loadClientConfig());
  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [qrOpen, setQrOpen] = useState(false);
  const [afterGameNotice, setAfterGameNotice] = useState<boolean>(overlaySeed.afterGame);

  const [theme, setTheme] = useState(loadSavedTheme);
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>('connecting');
  const [rttMs, setRttMs] = useState<number | null>(null);
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const [lanUrls, setLanUrls] = useState<string[]>([]);
  const [autoLaunch, setAutoLaunch] = useState(false);
  const [trayLowMemoryMode, setTrayLowMemoryMode] = useState(true);

  const [eyeState, setEyeState] = useState<EyeStateSnapshot>(() => {
    const base = createInitialState();
    if (overlaySeed.isOverlay && (overlaySeed.phase === 'BREAK_DUE' || overlaySeed.phase === 'RESTING')) {
      base.phase = overlaySeed.phase;
      if (overlaySeed.breakType) base.currentBreakType = overlaySeed.breakType;
    }
    return base;
  });
  const [settings, setSettings] = useState<UserSettings>(() => ({
    ...DEFAULT_SETTINGS,
    ...(overlaySeed.reminderMode ? { reminderMode: overlaySeed.reminderMode } : {}),
  }));
  const [devices, setDevices] = useState<DevicePresence[]>([]);
  const [stats, setStats] = useState<StatsSummary | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());

  const clientRef = useRef<AntiEyeSyncClient | null>(null);
  const prevPhaseRef = useRef(eyeState.phase);
  const lastAlertedVersionRef = useRef<number>(-1);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const isElectron = Boolean(window.antiEyeDesktop?.isElectron);
  const isDesktop =
    isElectron ||
    config.platform === 'windows' ||
    config.platform === 'macos' ||
    config.platform === 'linux';

  // 应用 MD3 主题
  useEffect(() => {
    if (isOverlayWindow) {
      document.body.classList.add('overlay-window');
    }
    applyMd3Theme(theme.seed, theme.mode);
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    const onSystemChange = () => applyMd3Theme(theme.seed, theme.mode);
    mq?.addEventListener?.('change', onSystemChange);
    return () => mq?.removeEventListener?.('change', onSystemChange);
  }, [theme, isOverlayWindow]);

  const handleThemeChange = (seed: ThemeSeedId, mode: ThemeMode) => {
    const next = { seed, mode };
    setTheme(next);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
  };

  // 若在 Electron 桌面端，读取内嵌同步服务器地址与开机自启状态
  useEffect(() => {
    if (!window.antiEyeDesktop) return;
    window.antiEyeDesktop
      .getServerInfo()
      .then((info) => {
        setAutoLaunch(info.autoLaunch);
        if (typeof info.trayLowMemoryMode === 'boolean') {
          setTrayLowMemoryMode(info.trayLowMemoryMode);
        }
        if (info.lanUrls.length > 0) {
          setLanUrls(info.lanUrls);
        }
        // 若用户未手动改过公网地址，自动指向内置桌面同步服务
        setConfig((prev) => {
          if (prev.serverUrl.startsWith('http://127.0.0.1') || prev.serverUrl.startsWith('http://localhost')) {
            const next = { ...prev, serverUrl: info.serverUrl };
            saveClientConfig(next);
            return next;
          }
          return prev;
        });
      })
      .catch(() => {});
  }, []);

  const refreshStats = useCallback(() => {
    clientRef.current
      ?.fetchStats()
      .then(setStats)
      .catch(() => {});
  }, []);

  // 将桌面端设备标识与连接配置同步给 Electron 主进程（供托盘极简省内存守护使用）
  useEffect(() => {
    if (isOverlayWindow || !window.antiEyeDesktop?.syncDesktopConfig) return;
    window.antiEyeDesktop
      .syncDesktopConfig({
        deviceId: config.deviceId,
        deviceName: config.deviceName,
        serverUrl: config.serverUrl,
        syncKey: config.syncKey,
      })
      .catch(() => {});
  }, [config.deviceId, config.deviceName, config.serverUrl, config.syncKey, isOverlayWindow]);

  // 若运行在 Android 原生 APK（Capacitor）中，自动把连接配置同步给 Kotlin 原生后台守护服务
  useEffect(() => {
    if (isOverlayWindow) return;
    try {
      const plugin = window.Capacitor?.Plugins?.EyeGuard;
      if (plugin && typeof plugin.startMonitoring === 'function') {
        Promise.resolve(
          plugin.startMonitoring({
            serverUrl: config.serverUrl,
            syncKey: config.syncKey,
            deviceId: config.deviceId,
            deviceName: config.deviceName,
          }),
        ).catch(() => {});
      }
    } catch {
      // ignore
    }
  }, [config.serverUrl, config.syncKey, config.deviceId, config.deviceName, isOverlayWindow]);

  // 建立 WebSocket 跨端同步客户端
  useEffect(() => {
    requestBrowserNotificationPermission();

    const client = new AntiEyeSyncClient(
      config,
      {
        onStatus: (status, rtt, offset) => {
          setConnectionStatus(status);
          setRttMs(rtt);
          setClockOffsetMs(offset);
        },
        onSnapshot: ({ state, settings: nextSettings, devices: nextDevices, lanUrls: urls }) => {
          setEyeState(state);
          if (nextSettings) setSettings(nextSettings);
          setDevices(nextDevices);
          if (urls && urls.length > 0) setLanUrls(urls);
        },
        onBreakTrigger: ({ targetDeviceId, breakType, durationSec, afterGame, state }) => {
          setEyeState(state);
          if (state.inGame || state.breakDeferredByGame) return;
          setAfterGameNotice(Boolean(afterGame));
          const shouldAlertHere =
            !targetDeviceId ||
            targetDeviceId === config.deviceId ||
            state.activeDeviceIds.includes(config.deviceId);
          if (shouldAlertHere && !isOverlayWindow && lastAlertedVersionRef.current !== state.version) {
            lastAlertedVersionRef.current = state.version;
            if (settingsRef.current.soundEnabled) {
              playChime('break_due');
            }
            const title = afterGame
              ? '🎮 刚打完一局游戏，该护眼休息啦！'
              : breakType === 'long'
                ? '该长休息一下啦！'
                : '20-20-20 护眼时间到！';
            const body = `请点击「开始远眺」，向 6 米外凝望 ${breakType === 'long' ? `${Math.round(durationSec / 60)} 分钟` : `${durationSec} 秒`} 放松双眼。`;
            showNativeBreakNotification(title, body);
          }
        },
      },
      { passivePresence: isCapacitorNative() },
    );

    clientRef.current = client;
    client.connect();

    // 首次拉取统计数据
    const statsTimer = window.setTimeout(() => {
      client
        .fetchStats()
        .then(setStats)
        .catch(() => {});
    }, 600);

    return () => {
      clearTimeout(statsTimer);
      client.disconnect();
      clientRef.current = null;
    };
    // 仅在端点或密钥变化时重建连接
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config.serverUrl, config.syncKey]);

  // 平台原生活跃状态感知（仅主窗口上报，避免遮罩子窗口重复上报）
  useEffect(() => {
    if (isOverlayWindow) return;
    const stop = startPlatformActivityWatcher({
      idleDetectSec: settings.idleDetectSec,
      onActive: () => clientRef.current?.reportActive(),
      onIdle: (lastInputAtMs) => clientRef.current?.reportIdle(lastInputAtMs),
    });
    return stop;
  }, [settings.idleDetectSec, isOverlayWindow]);

  // 同步游戏检测器配置至 Windows Electron 主进程
  useEffect(() => {
    if (isOverlayWindow || !window.antiEyeDesktop?.setGameDetectorConfig) return;
    window.antiEyeDesktop
      .setGameDetectorConfig({
        autoDetect: settings.gameModeAutoDetect,
        resumeDelaySec: settings.gameResumeDelaySec,
        gameProcesses: settings.gameProcesses || [],
      })
      .catch(() => {});
  }, [settings.gameModeAutoDetect, settings.gameResumeDelaySec, settings.gameProcesses, isOverlayWindow]);

  // 监听 Windows 自动/手动游戏状态变化并同步至全局状态机
  useEffect(() => {
    if (isOverlayWindow || !window.antiEyeDesktop?.onGameStateChange) return;
    return window.antiEyeDesktop.onGameStateChange((ev) => {
      clientRef.current?.reportGameState(ev.inGame, ev.gameName);
    });
  }, [isOverlayWindow]);

  // 监听 Electron 系统托盘快捷操作（如右键托盘「立即休息」「推迟 5 分钟」）
  useEffect(() => {
    if (!window.antiEyeDesktop || isOverlayWindow) return;
    return window.antiEyeDesktop.onTrayAction((ev) => {
      clientRef.current?.sendBreakAction(ev.action as BreakActionType, ev.snoozeSec);
    });
  }, [isOverlayWindow]);

  // Android 原生 APK 离线时，直接同步原生 EyeGuardService 的真实倒计时状态，保证界面与通知栏秒级一致、重启不归零
  useEffect(() => {
    if (isOverlayWindow || !isCapacitorNative() || connectionStatus === 'connected') return;
    const pullNative = () => {
      const fn = window.Capacitor?.Plugins?.EyeGuard?.getNativeState;
      if (typeof fn !== 'function') return;
      Promise.resolve(fn())
        .then((ns) => {
          if (!ns || ns.isConnected) return;
          setSettings((prev) => ({
            ...prev,
            workDurationSec: ns.workDurationSec || prev.workDurationSec,
            shortBreakSec: ns.shortBreakSec || prev.shortBreakSec,
          }));
          setEyeState((prev) => ({
            ...prev,
            phase: (ns.phase as EyeStateSnapshot['phase']) || prev.phase,
            accumulatedActiveMs: ns.accumulatedMs || 0,
            activeSegmentStartMs: ns.segmentStartMs > 0 ? ns.segmentStartMs : null,
            nextBreakAtMs: ns.nextBreakAtMs > 0 ? ns.nextBreakAtMs : null,
            snoozeUntilMs: ns.snoozeUntilMs > 0 ? ns.snoozeUntilMs : null,
          }));
        })
        .catch(() => {});
    };
    pullNative();
    const timer = window.setInterval(pullNative, 2000);
    const onVis = () => {
      if (!document.hidden) pullNative();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [connectionStatus, isOverlayWindow]);

  // 250ms 本地平滑倒计时渲染（窗口不可见时自动暂停以节省 CPU，切回前台瞬间恢复）
  useEffect(() => {
    let timer: number | null = null;
    const start = () => {
      if (timer !== null) return;
      setNowTick(Date.now());
      timer = window.setInterval(() => {
        setNowTick(Date.now());
      }, 250);
    };
    const stop = () => {
      if (timer !== null) {
        clearInterval(timer);
        timer = null;
      }
    };
    const onVis = () => {
      if (document.hidden && !isOverlayWindow) {
        stop();
      } else {
        start();
      }
    };
    if (!document.hidden || isOverlayWindow) {
      start();
    }
    document.addEventListener('visibilitychange', onVis);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [isOverlayWindow]);

  // 定期刷新统计数据
  useEffect(() => {
    if (isOverlayWindow) return;
    const timer = window.setInterval(() => refreshStats(), 30_000);
    return () => clearInterval(timer);
  }, [isOverlayWindow, refreshStats]);

  const syncedNowMs = nowTick + clockOffsetMs;
  const countdown = computeCountdown(eyeState, settings, syncedNowMs);

  // 监听状态跃迁：到点必提醒 + 休息结束播放提示音 + 同步 Electron 托盘与多屏遮罩
  useEffect(() => {
    if (isOverlayWindow) return;
    const prev = prevPhaseRef.current;

    const shouldAlertThisDevice =
      !eyeState.inGame &&
      !eyeState.breakDeferredByGame &&
      (!eyeState.primaryDeviceId ||
        eyeState.primaryDeviceId === config.deviceId ||
        eyeState.activeDeviceIds.includes(config.deviceId));

    // 兜底：若通过 state.updated 直接进入 BREAK_DUE（且不在游戏中），也确保发声 + 系统通知
    if (
      prev !== 'BREAK_DUE' &&
      eyeState.phase === 'BREAK_DUE' &&
      shouldAlertThisDevice &&
      lastAlertedVersionRef.current !== eyeState.version
    ) {
      lastAlertedVersionRef.current = eyeState.version;
      if (settings.soundEnabled) {
        playChime('break_due');
      }
      const isLong = eyeState.currentBreakType === 'long';
      const title = afterGameNotice
        ? '🎮 刚打完一局游戏，该护眼休息啦！'
        : isLong
          ? '该长休息一下啦！'
          : '20-20-20 护眼时间到！';
      const body = `请点击「开始远眺」，放松双眼 ${isLong ? `${Math.round(settings.longBreakSec / 60)} 分钟` : `${settings.shortBreakSec} 秒`}。`;
      showNativeBreakNotification(title, body);
    }

    if (eyeState.phase !== 'BREAK_DUE' && eyeState.phase !== 'RESTING') {
      setAfterGameNotice(false);
    }

    if (prev === 'RESTING' && eyeState.phase !== 'RESTING') {
      if (settings.soundEnabled) {
        playChime('rest_complete');
      }
      refreshStats();
    }
    prevPhaseRef.current = eyeState.phase;

    if (window.antiEyeDesktop) {
      const shouldShowDesktopOverlay =
        !eyeState.inGame &&
        !eyeState.breakDeferredByGame &&
        (eyeState.phase === 'RESTING' ||
          (eyeState.phase === 'BREAK_DUE' && shouldAlertThisDevice));

      if (shouldShowDesktopOverlay) {
        window.antiEyeDesktop.showBreakOverlay({
          phase: eyeState.phase,
          breakType: eyeState.currentBreakType,
          reminderMode: settings.reminderMode,
          afterGame: afterGameNotice,
          serverUrl: config.serverUrl,
          syncKey: config.syncKey,
        });
      } else {
        window.antiEyeDesktop.hideBreakOverlay();
      }
    }
  }, [
    eyeState.phase,
    eyeState.version,
    eyeState.inGame,
    eyeState.breakDeferredByGame,
    eyeState.primaryDeviceId,
    eyeState.activeDeviceIds,
    eyeState.currentBreakType,
    afterGameNotice,
    settings.reminderMode,
    settings.soundEnabled,
    settings.shortBreakSec,
    settings.longBreakSec,
    config.deviceId,
    config.serverUrl,
    config.syncKey,
    isOverlayWindow,
    refreshStats,
  ]);

  // 更新 Electron 系统托盘文字
  useEffect(() => {
    if (!window.antiEyeDesktop || isOverlayWindow) return;
    const meta = getPhaseMeta(eyeState.phase);
    window.antiEyeDesktop.updateTrayStatus({
      phase: eyeState.phase,
      label: meta.label,
      remainingText: formatMmSs(countdown.remainingMs),
      inGame: eyeState.inGame,
    });
  }, [eyeState.phase, eyeState.inGame, Math.ceil(countdown.remainingMs / 1000), isOverlayWindow]);

  const handleBreakAction = useCallback((action: BreakActionType, snoozeSec?: number) => {
    if (isOverlayWindow && window.antiEyeDesktop?.sendOverlayAction) {
      window.antiEyeDesktop.sendOverlayAction(action, snoozeSec);
    }
    if (isCapacitorNative() && connectionStatus !== 'connected') {
      const nativeAct = window.Capacitor?.Plugins?.EyeGuard?.sendNativeBreakAction;
      if (typeof nativeAct === 'function') {
        Promise.resolve(nativeAct({ action, snoozeSec })).catch(() => {});
      }
    }
    clientRef.current?.sendBreakAction(action, snoozeSec);
    if (action === 'complete_rest' || action === 'skip') {
      window.setTimeout(() => refreshStats(), 500);
    }
  }, [connectionStatus, isOverlayWindow, refreshStats]);

  const handleUpdateSettings = useCallback((patch: Partial<UserSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
    clientRef.current?.updateSettings(patch).catch(() => {});
  }, []);

  const handleSaveConfig = useCallback((next: LocalClientConfig) => {
    saveClientConfig(next);
    setConfig(next);
    clientRef.current?.updateConfig(next);
  }, []);

  const handleRemoveDevice = useCallback((deviceId: string) => {
    clientRef.current?.removeDevice(deviceId).catch(() => {});
  }, []);

  const handleExport = useCallback(async () => {
    try {
      const data = await clientRef.current?.exportData();
      if (!data) return;
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `anti-eye-report-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      // ignore
    }
  }, []);

  const handleToggleAutoLaunch = useCallback((enabled: boolean) => {
    window.antiEyeDesktop
      ?.setAutoLaunch(enabled)
      .then((res) => setAutoLaunch(res))
      .catch(() => {});
  }, []);

  const handleToggleTrayLowMemory = useCallback((enabled: boolean) => {
    window.antiEyeDesktop
      ?.setTrayLowMemoryMode?.(enabled)
      .then((res) => setTrayLowMemoryMode(res))
      .catch(() => {});
  }, []);

  const handleToggleGameMode = useCallback((enabled: boolean) => {
    if (window.antiEyeDesktop?.setManualGameMode) {
      window.antiEyeDesktop.setManualGameMode(enabled).catch(() => {});
    } else {
      clientRef.current?.reportGameState(enabled, enabled ? '手动游戏模式' : null);
    }
  }, []);

  // 独立多屏透明遮罩窗口模式（由 Windows Electron 拉起）
  if (isOverlayWindow) {
    if (
      eyeState.inGame ||
      eyeState.breakDeferredByGame ||
      (eyeState.phase !== 'BREAK_DUE' && eyeState.phase !== 'RESTING')
    ) {
      return null;
    }
    return (
      <BreakOverlay
        state={eyeState}
        settings={settings}
        remainingMs={countdown.remainingMs}
        afterGame={afterGameNotice}
        onAction={handleBreakAction}
      />
    );
  }

  const showInlineOverlay =
    !eyeState.inGame &&
    !eyeState.breakDeferredByGame &&
    (eyeState.phase === 'RESTING' ||
      (eyeState.phase === 'BREAK_DUE' &&
        (!eyeState.primaryDeviceId ||
          eyeState.primaryDeviceId === config.deviceId ||
          eyeState.activeDeviceIds.includes(config.deviceId))));

  return (
    <>
      <NavigationShell
        activeTab={activeTab}
        onSelectTab={(tab) => {
          setActiveTab(tab);
          if (tab === 'stats' || tab === 'dashboard') refreshStats();
        }}
        connectionStatus={connectionStatus}
        rttMs={rttMs}
        isDesktop={isDesktop}
        hasServerUrl={Boolean(config.serverUrl)}
        onQuickRest={() => handleBreakAction('start_rest')}
        onOpenQr={() => setQrOpen(true)}
      >
        {activeTab === 'dashboard' && (
          <>
            {!config.serverUrl && (
              <div
                className="md3-card-tonal"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  flexWrap: 'wrap',
                }}
              >
                <div style={{ fontSize: 13.5, lineHeight: 1.5 }}>
                  <strong>📱 尚未连接电脑同步服务（当前为本机单机护眼）</strong>
                  <div style={{ opacity: 0.85 }}>
                    前往「设备」页填入 Windows 电脑显示的局域网地址（如 http://192.168.x.x:3847）即可开启无缝接力。
                  </div>
                </div>
                <button
                  className="md3-btn md3-btn-filled"
                  style={{ height: 36, padding: '0 16px', fontSize: 13 }}
                  onClick={() => setActiveTab('devices')}
                >
                  去配置连接
                </button>
              </div>
            )}
            <DashboardPage
              state={eyeState}
              settings={settings}
              devices={devices}
              stats={stats}
              remainingMs={countdown.remainingMs}
              progress={countdown.progress}
              currentDeviceId={config.deviceId}
              isDesktop={isDesktop}
              onAction={handleBreakAction}
              onToggleGameMode={handleToggleGameMode}
              onOpenQr={() => setQrOpen(true)}
            />
          </>
        )}

        {activeTab === 'stats' && (
          <StatsPage stats={stats} onRefresh={refreshStats} onExport={handleExport} />
        )}

        {activeTab === 'devices' && (
          <DevicesPage
            devices={devices}
            config={config}
            connectionStatus={connectionStatus}
            rttMs={rttMs}
            clockOffsetMs={clockOffsetMs}
            lanUrls={lanUrls}
            isDesktop={isDesktop}
            onSaveConfig={handleSaveConfig}
            onRemoveDevice={handleRemoveDevice}
            onOpenQr={() => setQrOpen(true)}
            onReconnect={() => clientRef.current?.reconnectNow()}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsPage
            settings={settings}
            onUpdateSettings={handleUpdateSettings}
            themeSeed={theme.seed}
            themeMode={theme.mode}
            onChangeTheme={handleThemeChange}
            isElectron={isElectron}
            isDesktop={isDesktop}
            autoLaunch={autoLaunch}
            onToggleAutoLaunch={handleToggleAutoLaunch}
            trayLowMemoryMode={trayLowMemoryMode}
            onToggleTrayLowMemory={handleToggleTrayLowMemory}
          />
        )}
      </NavigationShell>

      {showInlineOverlay && (
        <BreakOverlay
          state={eyeState}
          settings={settings}
          remainingMs={countdown.remainingMs}
          afterGame={afterGameNotice}
          onAction={handleBreakAction}
        />
      )}

      <QRConnectModal
        open={qrOpen}
        onClose={() => setQrOpen(false)}
        lanUrls={lanUrls}
        serverUrl={config.serverUrl}
        syncKey={config.syncKey}
      />
    </>
  );
};
