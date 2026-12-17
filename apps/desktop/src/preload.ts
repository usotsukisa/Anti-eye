import { contextBridge, ipcRenderer } from 'electron';

const platformMap: Record<string, string> = {
  win32: 'windows',
  darwin: 'macos',
  linux: 'linux',
};

contextBridge.exposeInMainWorld('antiEyeDesktop', {
  isElectron: true,
  platform: platformMap[process.platform] || 'windows',
  getSnapshot: () => ipcRenderer.invoke('anti-eye:get-snapshot'),
  performAction: (action: string, snoozeSec?: number) =>
    ipcRenderer.invoke('anti-eye:action', { action, snoozeSec }),
  updateSettings: (patch: Record<string, unknown>) =>
    ipcRenderer.invoke('anti-eye:update-settings', patch),
  setManualGameMode: (enabled: boolean) => ipcRenderer.invoke('anti-eye:set-manual-game', enabled),
  setAutoLaunch: (enabled: boolean) => ipcRenderer.invoke('anti-eye:set-auto-launch', enabled),
  setTrayLowMemoryMode: (enabled: boolean) =>
    ipcRenderer.invoke('anti-eye:set-tray-low-memory', enabled),
  testSound: () => ipcRenderer.invoke('anti-eye:test-sound'),
  onStateUpdate: (cb: (payload: { state: unknown; settings: unknown }) => void) => {
    const listener = (_e: unknown, payload: { state: unknown; settings: unknown }) => cb(payload);
    ipcRenderer.on('anti-eye:state-update', listener);
    return () => ipcRenderer.removeListener('anti-eye:state-update', listener);
  },
  onSoundCue: (cb: (kind: 'pre_break' | 'rest_start' | 'rest_complete') => void) => {
    const listener = (_e: unknown, kind: 'pre_break' | 'rest_start' | 'rest_complete') => cb(kind);
    ipcRenderer.on('anti-eye:sound-cue', listener);
    return () => ipcRenderer.removeListener('anti-eye:sound-cue', listener);
  },
});
