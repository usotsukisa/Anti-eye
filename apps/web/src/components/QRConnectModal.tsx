import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Check, Copy, QrCode, Smartphone, X } from 'lucide-react';

interface QRConnectModalProps {
  open: boolean;
  onClose: () => void;
  lanUrls: string[];
  serverUrl: string;
  syncKey: string;
}

export const QRConnectModal: React.FC<QRConnectModalProps> = ({
  open,
  onClose,
  lanUrls,
  serverUrl,
  syncKey,
}) => {
  const candidates = lanUrls.length > 0 ? lanUrls : [serverUrl];
  const [selectedBase, setSelectedBase] = useState(candidates[0] || serverUrl);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (lanUrls.length > 0 && !lanUrls.includes(selectedBase)) {
      setSelectedBase(lanUrls[0]);
    }
  }, [lanUrls, selectedBase]);

  const pairUrl = `${selectedBase.replace(/\/+$/, '')}/?syncKey=${encodeURIComponent(syncKey)}`;

  useEffect(() => {
    if (!open) return;
    QRCode.toDataURL(pairUrl, {
      width: 240,
      margin: 2,
      color: { dark: '#181D19', light: '#FFFFFF' },
    })
      .then(setQrDataUrl)
      .catch(() => setQrDataUrl(''));
  }, [open, pairUrl]);

  if (!open) return null;

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(pairUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore
    }
  };

  return (
    <div className="md3-modal-backdrop" onClick={onClose}>
      <div className="md3-modal" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontWeight: 700, fontSize: 18 }}>
            <QrCode size={22} color="var(--md-primary)" />
            Android 手机扫码配对
          </div>
          <button className="md3-icon-btn" onClick={onClose} aria-label="关闭">
            <X size={20} />
          </button>
        </div>

        <p className="md3-muted" style={{ margin: 0, lineHeight: 1.55 }}>
          确保手机与电脑处于同一 Wi-Fi（或已部署公网服务器），使用 Android 浏览器扫描下方二维码，即可自动填入同步密钥并开启无缝接力。在浏览器菜单选择「添加到主屏幕」即可获得完整 MD3 应用体验。
        </p>

        {candidates.length > 1 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {candidates.map((u) => (
              <button
                key={u}
                className={`md3-chip ${selectedBase === u ? 'md3-chip-active' : ''}`}
                style={{ cursor: 'pointer', border: 'none' }}
                onClick={() => setSelectedBase(u)}
              >
                {u.replace(/^https?:\/\//, '')}
              </button>
            ))}
          </div>
        )}

        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 12,
            background: '#FFFFFF',
            borderRadius: 20,
            padding: 18,
          }}
        >
          {qrDataUrl ? (
            <img src={qrDataUrl} alt="Android 配对二维码" width={220} height={220} style={{ borderRadius: 12 }} />
          ) : (
            <div style={{ width: 220, height: 220, display: 'grid', placeItems: 'center', color: '#666' }}>
              生成中…
            </div>
          )}
          <div style={{ fontSize: 12, color: '#414942', wordBreak: 'break-all', textAlign: 'center' }}>
            {pairUrl}
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
          <span className="md3-muted" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Smartphone size={15} />
            房间密钥: <strong>{syncKey}</strong>
          </span>
          <button className="md3-btn md3-btn-tonal" style={{ height: 38 }} onClick={copyLink}>
            {copied ? <Check size={16} /> : <Copy size={16} />}
            {copied ? '已复制' : '复制链接'}
          </button>
        </div>
      </div>
    </div>
  );
};
