import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export type SoundCueKind = 'pre_break' | 'rest_start' | 'rest_complete';

/**
 * 纯 Node.js 生成柔和的 16-bit PCM 护眼风铃/颂钵 WAV 音频（零外部依赖），
 * 并通过 Windows 原生 Media.SoundPlayer 异步播放：
 * - 即使在托盘极致省内存模式（所有渲染窗口均已销毁）也能 100% 稳定发声；
 * - 彻底不受 Chromium Autoplay 策略限制。
 */
function buildChimeWavBuffer(notes: Array<{ freq: number; startSec: number; durSec: number; amp: number }>): Buffer {
  const sampleRate = 22050;
  const totalSec = Math.max(...notes.map((n) => n.startSec + n.durSec)) + 0.05;
  const numSamples = Math.ceil(sampleRate * totalSec);
  const dataSize = numSamples * 2; // 16-bit mono
  const buf = Buffer.alloc(44 + dataSize);

  // RIFF / WAVE header
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16); // PCM chunk size
  buf.writeUInt16LE(1, 20);  // PCM format
  buf.writeUInt16LE(1, 22);  // Mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28); // Byte rate
  buf.writeUInt16LE(2, 32);  // Block align
  buf.writeUInt16LE(16, 34); // Bits per sample
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    let sample = 0;
    for (const n of notes) {
      const dt = t - n.startSec;
      if (dt < 0 || dt > n.durSec) continue;
      // 柔和的起音包络 + 指数衰减，模拟风铃/颂钵泛音
      const attack = Math.min(1, dt / 0.025);
      const decay = Math.exp(-dt * (4.2 / n.durSec));
      const env = attack * decay;
      const fundamental = Math.sin(2 * Math.PI * n.freq * dt);
      const overtone = 0.22 * Math.sin(2 * Math.PI * n.freq * 2 * dt) * Math.exp(-dt * 7);
      sample += n.amp * env * (fundamental + overtone);
    }
    const clamped = Math.max(-0.95, Math.min(0.95, sample));
    buf.writeInt16LE(Math.round(clamped * 32767), 44 + i * 2);
  }

  return buf;
}

const CHIME_PRESETS: Record<SoundCueKind, Array<{ freq: number; startSec: number; durSec: number; amp: number }>> = {
  // 15 秒轻预告：温柔单音轻铃（G5）
  pre_break: [{ freq: 783.99, startSec: 0, durSec: 0.55, amp: 0.34 }],
  // 开始远眺：温暖上行三和弦风铃（C5 -> E5 -> G5）
  rest_start: [
    { freq: 523.25, startSec: 0.0, durSec: 0.75, amp: 0.34 },
    { freq: 659.25, startSec: 0.14, durSec: 0.8, amp: 0.34 },
    { freq: 783.99, startSec: 0.28, durSec: 0.95, amp: 0.36 },
  ],
  // 远眺结束：清脆愉悦双音回响（E5 -> A5）
  rest_complete: [
    { freq: 659.25, startSec: 0.0, durSec: 0.65, amp: 0.34 },
    { freq: 880.0, startSec: 0.16, durSec: 0.85, amp: 0.36 },
  ],
};

export class NativeSoundPlayer {
  private wavPaths: Partial<Record<SoundCueKind, string>> = {};
  private initialized = false;

  constructor(private cacheDir: string) {}

  private ensureWavs(): void {
    if (this.initialized) return;
    this.initialized = true;
    try {
      fs.mkdirSync(this.cacheDir, { recursive: true });
      for (const kind of Object.keys(CHIME_PRESETS) as SoundCueKind[]) {
        const filePath = path.join(this.cacheDir, `anti-eye-${kind}-v2.wav`);
        if (!fs.existsSync(filePath)) {
          fs.writeFileSync(filePath, buildChimeWavBuffer(CHIME_PRESETS[kind]));
        }
        this.wavPaths[kind] = filePath;
      }
    } catch {
      // ignore disk errors
    }
  }

  play(kind: SoundCueKind): void {
    if (process.platform !== 'win32') return;
    this.ensureWavs();
    const filePath = this.wavPaths[kind];
    if (!filePath || !fs.existsSync(filePath)) return;

    const escaped = filePath.replace(/'/g, "''");
    const cmd = `$p = New-Object System.Media.SoundPlayer '${escaped}'; $p.PlaySync(); $p.Dispose()`;
    try {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', cmd],
        { windowsHide: true, timeout: 6000 },
        () => {
          // fire-and-forget
        },
      );
    } catch {
      // ignore
    }
  }
}
