import { ChildProcess, spawn } from 'node:child_process';

export interface GameStateEvent {
  inGame: boolean;
  gameName: string | null;
  source: 'auto_d3d' | 'auto_fullscreen' | 'auto_process' | 'manual' | 'none';
}

export interface GameDetectorConfig {
  autoDetect: boolean;
  resumeDelaySec: number;
  gameProcesses: string[];
}

const IGNORED_SHELL_PROCS = new Set([
  'explorer',
  'shellexperiencehost',
  'startmenuexperiencehost',
  'searchhost',
  'searchapp',
  'lockapp',
  'dwm',
  'applicationframehost',
  'taskmgr',
  'anti-eye',
  'farlook',
  'electron',
]);

// 单常驻 PowerShell + Win32 P/Invoke 探针（仅启动编译一次，每 2.5 秒零开销检测）
const PS_PROBE_SCRIPT = `
$code = @"
using System;
using System.Runtime.InteropServices;

public static class AntiEyeGameProbe {
    [StructLayout(LayoutKind.Sequential)]
    public struct RECT { public int Left, Top, Right, Bottom; }

    [StructLayout(LayoutKind.Sequential)]
    public struct MONITORINFO {
        public int cbSize;
        public RECT rcMonitor;
        public RECT rcWork;
        public uint dwFlags;
    }

    [DllImport("shell32.dll")]
    public static extern int SHQueryUserNotificationState(out int state);

    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);

    [DllImport("user32.dll")]
    public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);

    [DllImport("user32.dll")]
    public static extern IntPtr MonitorFromWindow(IntPtr hWnd, uint dwFlags);

    [DllImport("user32.dll")]
    public static extern bool GetMonitorInfo(IntPtr hMonitor, ref MONITORINFO lpmi);

    public static bool IsFullscreen(IntPtr hWnd) {
        if (hWnd == IntPtr.Zero) return false;
        RECT r;
        if (!GetWindowRect(hWnd, out r)) return false;
        IntPtr mon = MonitorFromWindow(hWnd, 2);
        if (mon == IntPtr.Zero) return false;
        MONITORINFO mi = new MONITORINFO();
        mi.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
        if (!GetMonitorInfo(mon, ref mi)) return false;
        int tol = 2;
        return r.Left <= mi.rcMonitor.Left + tol &&
               r.Top <= mi.rcMonitor.Top + tol &&
               r.Right >= mi.rcMonitor.Right - tol &&
               r.Bottom >= mi.rcMonitor.Bottom - tol;
    }
    public static string GetForegroundProcessName(IntPtr hWnd) {
        if (hWnd == IntPtr.Zero) return "";
        uint pid = 0;
        GetWindowThreadProcessId(hWnd, out pid);
        if (pid == 0) return "";
        try {
            return System.Diagnostics.Process.GetProcessById((int)pid).ProcessName;
        } catch {
            return "";
        }
    }
}
"@
Add-Type -TypeDefinition $code -ErrorAction Stop
$lastLine = ""
while ($true) {
    try {
        $qstate = 0
        [void][AntiEyeGameProbe]::SHQueryUserNotificationState([ref]$qstate)
        $hwnd = [AntiEyeGameProbe]::GetForegroundWindow()
        $procName = [AntiEyeGameProbe]::GetForegroundProcessName($hwnd)
        $isFs = [AntiEyeGameProbe]::IsFullscreen($hwnd)
        $isD3d = ($qstate -eq 3)
        $json = '{"d3d":' + ($isD3d.ToString().ToLower()) + ',"fs":' + ($isFs.ToString().ToLower()) + ',"proc":' + (ConvertTo-Json $procName -Compress) + '}'
        if ($json -ne $lastLine) {
            [Console]::Out.WriteLine($json)
            [Console]::Out.Flush()
            $lastLine = $json
        }
    } catch {}
    Start-Sleep -Milliseconds 2500
}
`;

export class WindowsGameDetector {
  private child: ChildProcess | null = null;
  private buffer = '';
  private config: GameDetectorConfig;
  private manualOverride = false;
  private lastProbe: { d3d: boolean; fs: boolean; proc: string } = {
    d3d: false,
    fs: false,
    proc: '',
  };
  private currentEvent: GameStateEvent = { inGame: false, gameName: null, source: 'none' };
  private exitDebounceTimer: NodeJS.Timeout | null = null;

  constructor(
    initialConfig: GameDetectorConfig,
    private onChange: (ev: GameStateEvent) => void,
  ) {
    this.config = { ...initialConfig };
  }

  start(): void {
    if (process.platform !== 'win32' || this.child) return;
    const encoded = Buffer.from(PS_PROBE_SCRIPT, 'utf16le').toString('base64');
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    this.child = child;

    child.stdout?.on('data', (chunk: Buffer) => {
      this.buffer += chunk.toString('utf8');
      let idx: number;
      while ((idx = this.buffer.indexOf('\n')) !== -1) {
        const line = this.buffer.slice(0, idx).trim();
        this.buffer = this.buffer.slice(idx + 1);
        if (!line.startsWith('{')) continue;
        try {
          const parsed = JSON.parse(line) as { d3d?: boolean; fs?: boolean; proc?: string };
          this.lastProbe = {
            d3d: Boolean(parsed.d3d),
            fs: Boolean(parsed.fs),
            proc: String(parsed.proc || ''),
          };
          this.evaluate();
        } catch {
          // ignore malformed line
        }
      }
    });

    child.on('exit', () => {
      if (this.child === child) this.child = null;
    });
  }

  stop(): void {
    if (this.exitDebounceTimer) {
      clearTimeout(this.exitDebounceTimer);
      this.exitDebounceTimer = null;
    }
    if (this.child) {
      try {
        this.child.kill();
      } catch {
        // ignore
      }
      this.child = null;
    }
  }

  updateConfig(patch: Partial<GameDetectorConfig>): void {
    this.config = { ...this.config, ...patch };
    this.evaluate();
  }

  setManualOverride(enabled: boolean): void {
    this.manualOverride = enabled;
    this.evaluate(true);
  }

  isManualOverride(): boolean {
    return this.manualOverride;
  }

  getCurrentState(): GameStateEvent {
    return this.currentEvent;
  }

  private evaluate(immediateExit = false): void {
    const next = this.computeDesiredState();

    // 进入游戏：立刻生效（0 延迟防打扰）
    if (next.inGame) {
      if (this.exitDebounceTimer) {
        clearTimeout(this.exitDebounceTimer);
        this.exitDebounceTimer = null;
      }
      if (
        !this.currentEvent.inGame ||
        this.currentEvent.gameName !== next.gameName ||
        this.currentEvent.source !== next.source
      ) {
        this.currentEvent = next;
        this.onChange(next);
      }
      return;
    }

    // 离开游戏：默认延迟 resumeDelaySec 秒，避免对局中快速 Alt+Tab 误弹出
    if (!this.currentEvent.inGame) return;

    const delayMs = immediateExit ? 0 : Math.max(0, this.config.resumeDelaySec * 1000);
    if (delayMs === 0) {
      if (this.exitDebounceTimer) {
        clearTimeout(this.exitDebounceTimer);
        this.exitDebounceTimer = null;
      }
      this.currentEvent = next;
      this.onChange(next);
      return;
    }

    if (!this.exitDebounceTimer) {
      this.exitDebounceTimer = setTimeout(() => {
        this.exitDebounceTimer = null;
        const recheck = this.computeDesiredState();
        if (!recheck.inGame && this.currentEvent.inGame) {
          this.currentEvent = recheck;
          this.onChange(recheck);
        }
      }, delayMs);
    }
  }

  private computeDesiredState(): GameStateEvent {
    if (this.manualOverride) {
      return { inGame: true, gameName: '手动游戏模式', source: 'manual' };
    }

    if (!this.config.autoDetect) {
      return { inGame: false, gameName: null, source: 'none' };
    }

    const procRaw = this.lastProbe.proc.trim();
    const procLower = procRaw.toLowerCase().replace(/\.exe$/i, '');

    if (procLower && IGNORED_SHELL_PROCS.has(procLower)) {
      return { inGame: false, gameName: null, source: 'none' };
    }

    // 1. 命中内置/用户自定义游戏进程名单（支持窗口化与无边框全屏游戏）
    if (procLower) {
      const matched = this.config.gameProcesses.find(
        (g) => g.trim().toLowerCase().replace(/\.exe$/i, '') === procLower,
      );
      if (matched) {
        return { inGame: true, gameName: procRaw || matched, source: 'auto_process' };
      }
    }

    // 2. Direct3D 独占全屏游戏
    if (this.lastProbe.d3d) {
      return { inGame: true, gameName: procRaw || '全屏游戏', source: 'auto_d3d' };
    }

    // 3. 无边框全屏应用（覆盖含任务栏在内的整个屏幕）
    if (this.lastProbe.fs && procRaw) {
      return { inGame: true, gameName: `${procRaw} (全屏)`, source: 'auto_fullscreen' };
    }

    return { inGame: false, gameName: null, source: 'none' };
  }
}
