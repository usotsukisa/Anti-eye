import React, { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { Camera, ClipboardPaste, X } from 'lucide-react';

interface QRScannerModalProps {
  open: boolean;
  onClose: () => void;
  onScanned: (result: { serverUrl: string; syncKey: string }) => void;
}

export function parsePairingUrl(raw: string): { serverUrl: string; syncKey?: string } | null {
  const text = raw.trim();
  if (!text) return null;
  try {
    const normalized = /^https?:\/\//i.test(text) ? text : `http://${text}`;
    const u = new URL(normalized);
    const serverUrl = `${u.protocol}//${u.host}`;
    const syncKey = u.searchParams.get('syncKey')?.trim() || undefined;
    return { serverUrl, syncKey };
  } catch {
    return null;
  }
}

export const QRScannerModal: React.FC<QRScannerModalProps> = ({ open, onClose, onScanned }) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [pasteError, setPasteError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let active = true;
    let stream: MediaStream | null = null;
    let scanTimer: number | null = null;

    const startCamera = async () => {
      setErrorMsg(null);
      try {
        const capPlugin = window.Capacitor?.Plugins?.EyeGuard;
        if (capPlugin?.requestCameraPermission) {
          const perm = await capPlugin.requestCameraPermission();
          if (!perm?.granted) {
            setErrorMsg('未获得相机权限，你可以在系统设置中开启，或直接点击下方「粘贴配对链接」。');
            return;
          }
        }
        if (!navigator.mediaDevices?.getUserMedia) {
          setErrorMsg('当前环境不支持调起相机，请使用下方「粘贴配对链接」或手动输入地址。');
          return;
        }
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 720 }, height: { ideal: 720 } },
          audio: false,
        });
        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        await video.play();

        scanTimer = window.setInterval(() => {
          if (!active || !videoRef.current || !canvasRef.current) return;
          const v = videoRef.current;
          if (v.readyState < 2 || v.videoWidth === 0) return;
          const c = canvasRef.current;
          const w = Math.min(480, v.videoWidth);
          const h = Math.round((v.videoHeight / v.videoWidth) * w);
          c.width = w;
          c.height = h;
          const ctx = c.getContext('2d', { willReadFrequently: true });
          if (!ctx) return;
          ctx.drawImage(v, 0, 0, w, h);
          const img = ctx.getImageData(0, 0, w, h);
          const code = jsQR(img.data, w, h, { inversionAttempts: 'dontInvert' });
          if (code?.data) {
            const parsed = parsePairingUrl(code.data);
            if (parsed) {
              active = false;
              onScanned({
                serverUrl: parsed.serverUrl,
                syncKey: parsed.syncKey || 'my-anti-eye-room',
              });
              onClose();
            }
          }
        }, 160);
      } catch {
        setErrorMsg('无法开启相机（可能是未授权或被占用），请直接点击下方「粘贴配对链接」或手动输入。');
      }
    };

    startCamera();

    return () => {
      active = false;
      if (scanTimer) clearInterval(scanTimer);
      if (stream) {
        stream.getTracks().forEach((t) => t.stop());
      }
    };
  }, [open, onClose, onScanned]);

  if (!open) return null;

  const handlePasteLink = async () => {
    setPasteError(null);
    try {
      const text = await navigator.clipboard.readText();
      const parsed = parsePairingUrl(text);
      if (parsed) {
        onScanned({
          serverUrl: parsed.serverUrl,
          syncKey: parsed.syncKey || 'my-anti-eye-room',
        });
        onClose();
      } else {
        setPasteError('剪贴板中未识别到有效的 Anti-Eye 配对链接');
      }
    } catch {
      setPasteError('无法读取剪贴板，请直接粘贴到输入框中');
    }
  };

  return (
    <div className="md3-modal-backdrop" onClick={onClose}>
      <div className="md3-modal" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontWeight: 700, fontSize: 17 }}>
            <Camera size={20} color="var(--md-primary)" />
            扫描电脑配对二维码
          </div>
          <button className="md3-icon-btn" onClick={onClose} aria-label="关闭">
            <X size={20} />
          </button>
        </div>

        <p className="md3-muted" style={{ margin: 0 }}>
          在 Windows 电脑端点击右上角二维码图标，将镜头对准二维码即可 2 秒自动填好地址与同步密钥。
        </p>

        {errorMsg ? (
          <div className="md3-card" style={{ padding: 16, textAlign: 'center', fontSize: 13 }}>
            {errorMsg}
          </div>
        ) : (
          <div
            style={{
              position: 'relative',
              width: '100%',
              aspectRatio: '1 / 1',
              borderRadius: 22,
              overflow: 'hidden',
              background: '#0B0F0C',
            }}
          >
            <video
              ref={videoRef}
              playsInline
              muted
              style={{ width: '100%', height: '100%', objectFit: 'cover' }}
            />
            <div
              style={{
                position: 'absolute',
                inset: '18%',
                border: '3px solid var(--md-primary-container)',
                borderRadius: 20,
                boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.38)',
                pointerEvents: 'none',
              }}
            />
            <canvas ref={canvasRef} style={{ display: 'none' }} />
          </div>
        )}

        {pasteError && (
          <div style={{ fontSize: 12.5, color: 'var(--md-error)', textAlign: 'center' }}>{pasteError}</div>
        )}

        <button className="md3-btn md3-btn-tonal md3-btn-lg" onClick={handlePasteLink}>
          <ClipboardPaste size={17} />
          从剪贴板粘贴配对链接
        </button>
      </div>
    </div>
  );
};
