let audioCtx: AudioContext | null = null;

function getCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!audioCtx) audioCtx = new Ctor();
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

/**
 * 柔和的护眼风铃/颂钵提示音（无需外部音频文件，纯 Web Audio 合成）
 */
export function playChime(kind: 'break_due' | 'rest_complete'): void {
  const ctx = getCtx();
  if (!ctx) return;

  const now = ctx.currentTime;
  const freqs = kind === 'break_due' ? [523.25, 659.25, 783.99] : [659.25, 880.0];

  freqs.forEach((freq, idx) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now + idx * 0.14);

    gain.gain.setValueAtTime(0.0001, now + idx * 0.14);
    gain.gain.exponentialRampToValueAtTime(0.11, now + idx * 0.14 + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.14 + 1.15);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now + idx * 0.14);
    osc.stop(now + idx * 0.14 + 1.2);
  });
}
