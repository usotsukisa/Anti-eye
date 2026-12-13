import { contextBridge, ipcRenderer } from 'electron';

const platformMap: Record<string, string> = {
  win32: 'windows',
  darwin: 'macos',
  linux: 'linux',
};

contextBridge.exposeInMainWorld('antiEyeDesktop', {
  isElectron: true,
  platform: platformMap[process.platform] || 'windows',
  getServerInfo: () => ipcRenderer.invoke('anti-eye:get-server-info'),
  setAutoLaunch: (enabled: boolean) => ipcRenderer.invoke('anti-eye:set-auto-launch', enabled),
  setTrayLowMemoryMode: (enabled: boolean) => ipcRenderer.invoke('anti-eye:set-tray-low-memory', enabled),
  syncDesktopConfig: (cfg: {
    deviceId: string;
    deviceName: string;
    serverUrl: string;
    syncKey: string;
  }) => ipcRenderer.invoke('anti-eye:sync-desktop-config', cfg),
  setIdleThreshold: (idleSec: number) => ipcRenderer.invoke('anti-eye:set-idle-threshold', idleSec),
  setGameDetectorConfig: (cfg: { autoDetect: boolean; resumeDelaySec: number; gameProcesses: string[] }) =>
    ipcRenderer.invoke('anti-eye:set-game-config', cfg),
  setManualGameMode: (enabled: boolean) => ipcRenderer.invoke('anti-eye:set-manual-game', enabled),
  updateTrayStatus: (payload: { phase: string; label: string; remainingText: string; inGame?: boolean }) => {
    ipcRenderer.send('anti-eye:tray-status', payload);
  },
  notifyBreak: (payload: { title: string; body: string }) => {
    ipcRenderer.send('anti-eye:notify-break', payload);
  },
  showBreakOverlay: (payload: {
    phase: string;
    breakType: string;
    reminderMode: string;
    serverUrl?: string;
    syncKey?: string;
  }) => {
    ipcRenderer.send('anti-eye:show-overlay', payload);
  },
  hideBreakOverlay: () => {
    ipcRenderer.send('anti-eye:hide-overlay');
  },
  sendOverlayAction: (action: string, snoozeSec?: number) => {
    ipcRenderer.send('anti-eye:overlay-action', { action, snoozeSec });
  },
  onActivityChange: (cb: (ev: { isActive: boolean; lastInputAtMs: number; reason: string }) => void) => {
    const listener = (_e: unknown, ev: { isActive: boolean; lastInputAtMs: number; reason: string }) => cb(ev);
    ipcRenderer.on('anti-eye:activity-change', listener);
    return () => ipcRenderer.removeListener('anti-eye:activity-change', listener);
  },
  onTrayAction: (cb: (ev: { action: string; snoozeSec?: number }) => void) => {
    const listener = (_e: unknown, ev: { action: string; snoozeSec?: number }) => cb(ev);
    ipcRenderer.on('anti-eye:tray-action', listener);
    return () => ipcRenderer.removeListener('anti-eye:tray-action', listener);
  },
  onGameStateChange: (cb: (ev: { inGame: boolean; gameName: string | null; source: string }) => void) => {
    const listener = (_e: unknown, ev: { inGame: boolean; gameName: string | null; source: string }) => cb(ev);
    ipcRenderer.on('anti-eye:game-state-change', listener);
    return () => ipcRenderer.removeListener('anti-eye:game-state-change', listener);
  },
});
