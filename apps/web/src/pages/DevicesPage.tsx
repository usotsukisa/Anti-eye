import React, { useCallback, useEffect, useState } from 'react';
import {
  BatteryCharging,
  BellRing,
  Camera,
  Check,
  CheckCircle2,
  ClipboardPaste,
  CloudUpload,
  Laptop,
  Link2,
  QrCode,
  RefreshCw,
  Server,
  ShieldCheck,
  Smartphone,
  Trash2,
  Wifi,
} from 'lucide-react';
import type { DevicePresence } from '@anti-eye/shared';
import { QRScannerModal, parsePairingUrl } from '../components/QRScannerModal';
import {
  AndroidGuardHealth,
  LocalClientConfig,
  isCapacitorNative,
} from '../services/platform';
import type { ConnectionStatus } from '../services/syncClient';
import { PlatformIcon } from './DashboardPage';

interface DevicesPageProps {
  devices: DevicePresence[];
  config: LocalClientConfig;
  connectionStatus: ConnectionStatus;
  rttMs: number | null;
  clockOffsetMs: number;
  lanUrls: string[];
  isDesktop: boolean;
  onSaveConfig: (next: LocalClientConfig) => void;
  onRemoveDevice: (deviceId: string) => void;
  onOpenQr: () => void;
  onReconnect: () => void;
}

export const DevicesPage: React.FC<DevicesPageProps> = ({
  devices,
  config,
  connectionStatus,
  rttMs,
  clockOffsetMs,
  lanUrls,
  isDesktop,
  onSaveConfig,
  onRemoveDevice,
  onOpenQr,
  onReconnect,
}) => {
  const [deviceName, setDeviceName] = useState(config.deviceName);
  const [serverUrl, setServerUrl] = useState(config.serverUrl);
  const [syncKey, setSyncKey] = useState(config.syncKey);
  const [savedToast, setSavedToast] = useState(false);
  const [scanHint, setScanHint] = useState<string | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [guardHealth, setGuardHealth] = useState<AndroidGuardHealth | null>(null);

  const isNativeAndroid = isCapacitorNative();

  const refreshHealth = useCallback(() => {
    const plugin = window.Capacitor?.Plugins?.EyeGuard;
    if (!plugin?.getGuardHealth) return;
    Promise.resolve(plugin.getGuardHealth())
      .then((res) => {
        if (res) setGuardHealth(res);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    setServerUrl(config.serverUrl);
    setSyncKey(config.syncKey);
    setDeviceName(config.deviceName);
  }, [config.serverUrl, config.syncKey, config.deviceName]);

  useEffect(() => {
    if (!isNativeAndroid) return;
    refreshHealth();
    const onFocus = () => refreshHealth();
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [isNativeAndroid, refreshHealth, connectionStatus]);

  const applyAndSave = (nextServer: string, nextKey: string, nextName = deviceName) => {
    const cleanedServer = nextServer.trim().replace(/\/+$/, '');
    const cleanedKey = nextKey.trim() || 'my-anti-eye-room';
    setServerUrl(cleanedServer);
    setSyncKey(cleanedKey);
    onSaveConfig({
      ...config,
      deviceName: nextName.trim() || config.deviceName,
      serverUrl: cleanedServer,
      syncKey: cleanedKey,
    });
    setSavedToast(true);
    setTimeout(() => setSavedToast(false), 2000);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    applyAndSave(serverUrl, syncKey, deviceName);
  };

  const handleQuickPaste = async () => {
    setScanHint(null);
    try {
      const text = await navigator.clipboard.readText();
      const parsed = parsePairingUrl(text);
      if (parsed) {
        applyAndSave(parsed.serverUrl, parsed.syncKey || syncKey);
      } else {
        setScanHint('剪贴板中未识别到 Anti-Eye 配对链接');
      }
    } catch {
      setScanHint('无法读取剪贴板，请直接粘贴到下方输入框');
    }
  };

  const handleOpenScanner = async () => {
    setScanHint(null);
    const nativeScanner = window.Capacitor?.Plugins?.EyeGuard?.scanQrCode;
    if (isNativeAndroid && typeof nativeScanner === 'function') {
      try {
        const res = await Promise.resolve(nativeScanner());
        if (res?.denied) {
          setScanHint('未获得相机权限，请在系统应用权限中开启相机后再试');
          return;
        }
        if (res?.rawValue) {
          const parsed = parsePairingUrl(res.rawValue);
          if (parsed) {
            applyAndSave(parsed.serverUrl, parsed.syncKey || syncKey);
          } else {
            setScanHint('识别到的二维码不是 Anti-Eye 配对链接');
          }
        }
        return;
      } catch {
        setScanHint('原生扫码启动失败，已切换备用模式');
      }
    }
    setScannerOpen(true);
  };

  return (
    <>
      {/* 桌面端显示“手机扫码配对”横幅；手机端显示“扫码配对 + 连接状态” */}
      {isDesktop ? (
        <section
          className="md3-card-tonal"
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 14,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div
              style={{
                width: 44,
                height: 44,
                borderRadius: 14,
                background: 'var(--md-primary)',
                color: 'var(--md-on-primary)',
                display: 'grid',
                placeItems: 'center',
                flexShrink: 0,
              }}
            >
              <Smartphone size={22} />
            </div>
            <div>
              <div style={{ fontWeight: 700, fontSize: 15.5 }}>把 Android 手机接入无缝护眼接力</div>
              <div style={{ fontSize: 12.5, opacity: 0.85, marginTop: 2 }}>
                手机端点击「扫电脑二维码」或输入下方局域网地址即可实时接力。
              </div>
            </div>
          </div>
          <button className="md3-btn md3-btn-filled" onClick={onOpenQr}>
            <QrCode size={17} />
            展示配对二维码
          </button>
        </section>
      ) : (
        <section
          className={connectionStatus === 'connected' ? 'md3-card-primary-soft' : 'md3-card-tonal'}
          style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div
              style={{
                width: 44,
                height: 44,
                borderRadius: 14,
                background: 'var(--md-primary)',
                color: 'var(--md-on-primary)',
                display: 'grid',
                placeItems: 'center',
                flexShrink: 0,
              }}
            >
              <Laptop size={22} />
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 700, fontSize: 15 }}>
                {connectionStatus === 'connected'
                  ? '已与 Windows 电脑实时同步'
                  : '扫码连接 Windows 电脑'}
              </div>
              <div style={{ fontSize: 12.5, opacity: 0.85, marginTop: 2 }}>
                {connectionStatus === 'connected'
                  ? `延迟 ${rttMs ?? 0}ms · 出门自动离线守护，回家连 Wi-Fi 自动补传`
                  : '点击扫码对准电脑端二维码，2 秒完成配置，无需手打 IP。'}
              </div>
            </div>
          </div>

          <div className="bento-2">
            <button className="md3-btn md3-btn-filled md3-btn-compact" onClick={handleOpenScanner}>
              <Camera size={16} />
              扫电脑二维码
            </button>
            <button className="md3-btn md3-btn-surface md3-btn-compact" onClick={handleQuickPaste}>
              <ClipboardPaste size={16} />
              粘贴配对链接
            </button>
          </div>
          {scanHint && (
            <div style={{ fontSize: 12.5, opacity: 0.9, paddingTop: 2 }}>{scanHint}</div>
          )}
        </section>
      )}

      {/* Android 原生后台保活体检 & 外出离线补传状态卡 */}
      {isNativeAndroid && guardHealth && (
        <section className="md3-card-elevated">
          <div className="md3-card-header" style={{ marginBottom: 8 }}>
            <div className="md3-card-title">
              <ShieldCheck size={18} color="var(--md-primary)" />
              Android 后台保活与离线体检
            </div>
            <button
              className="md3-icon-btn"
              style={{ width: 32, height: 32 }}
              onClick={refreshHealth}
              title="重新检测"
            >
              <RefreshCw size={15} />
            </button>
          </div>

          <div className="setting-row">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <BellRing size={17} color="var(--md-primary)" />
              <div>
                <div style={{ fontWeight: 600, fontSize: 14 }}>通知与悬浮强提醒</div>
                <div className="md3-muted">刷其他 App 时弹出 20-20-20 护眼提醒</div>
              </div>
            </div>
            {guardHealth.notificationsGranted ? (
              <span className="md3-chip md3-chip-active">
                <CheckCircle2 size={13} /> 已开启
              </span>
            ) : (
              <button
                className="md3-btn md3-btn-filled"
                style={{ height: 34, padding: '0 14px', fontSize: 12.5 }}
                onClick={() => window.Capacitor?.Plugins?.EyeGuard?.openNotificationSettings?.()}
              >
                去开启
              </button>
            )}
          </div>

          <div className="setting-row">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <BatteryCharging size={17} color="var(--md-primary)" />
              <div>
                <div style={{ fontWeight: 600, fontSize: 14 }}>电池优化（防杀后台）</div>
                <div className="md3-muted">设为无限制，息屏零耗电且不被系统清理</div>
              </div>
            </div>
            {guardHealth.ignoringBatteryOptimizations ? (
              <span className="md3-chip md3-chip-active">
                <CheckCircle2 size={13} /> 无限制
              </span>
            ) : (
              <button
                className="md3-btn md3-btn-tonal"
                style={{ height: 34, padding: '0 14px', fontSize: 12.5 }}
                onClick={() => window.Capacitor?.Plugins?.EyeGuard?.openBatterySettings?.()}
              >
                去设置
              </button>
            )}
          </div>

          <div className="setting-row">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <CloudUpload size={17} color="var(--md-tertiary)" />
              <div>
                <div style={{ fontWeight: 600, fontSize: 14 }}>外出离线缓存队列</div>
                <div className="md3-muted">
                  外出期间独立守护记录，回家连上 Wi-Fi 自动补传合并
                </div>
              </div>
            </div>
            <span className="md3-chip">
              {guardHealth.pendingSegments + guardHealth.pendingEvents === 0
                ? '已全部同步'
                : `待补传 ${guardHealth.pendingSegments + guardHealth.pendingEvents} 条`}
            </span>
          </div>
        </section>
      )}

      {/* 同步服务器配置 */}
      <section className="md3-card-elevated">
        <div className="md3-card-header">
          <div className="md3-card-title">
            <Server size={18} color="var(--md-primary)" />
            同步服务器配置
          </div>
          <button className="md3-btn md3-btn-text" style={{ height: 32, fontSize: 12.5 }} onClick={onReconnect}>
            <RefreshCw size={14} />
            重连
          </button>
        </div>

        <form onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div>
            <label className="md3-muted" style={{ display: 'block', marginBottom: 6, fontWeight: 600 }}>
              同步服务器地址（电脑局域网地址或云端地址）
            </label>
            <input
              className="md3-input"
              value={serverUrl}
              onChange={(e) => setServerUrl(e.target.value)}
              placeholder="例如：http://192.168.1.100:3847"
              inputMode="url"
            />
          </div>

          <div className="grid-2">
            <div>
              <label className="md3-muted" style={{ display: 'block', marginBottom: 6, fontWeight: 600 }}>
                私人同步密钥（两端保持一致）
              </label>
              <input
                className="md3-input"
                value={syncKey}
                onChange={(e) => setSyncKey(e.target.value)}
                placeholder="my-anti-eye-room"
              />
            </div>

            <div>
              <label className="md3-muted" style={{ display: 'block', marginBottom: 6, fontWeight: 600 }}>
                本机名称
              </label>
              <input
                className="md3-input"
                value={deviceName}
                onChange={(e) => setDeviceName(e.target.value)}
                placeholder="例如：我的 Android 手机"
              />
            </div>
          </div>

          {isDesktop && lanUrls.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
              <span className="md3-muted" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <Link2 size={13} /> 供手机填入的局域网地址:
              </span>
              {lanUrls.map((u) => (
                <span key={u} className="md3-chip md3-chip-active" style={{ height: 26, fontSize: 12 }}>
                  {u}
                </span>
              ))}
            </div>
          )}

          <button type="submit" className="md3-btn md3-btn-filled md3-btn-lg" style={{ marginTop: 4 }}>
            {savedToast ? <Check size={18} /> : <Wifi size={18} />}
            {savedToast ? '已保存并重新同步' : '保存并立即同步'}
          </button>
        </form>
      </section>

      {/* 已绑定设备列表 */}
      <section className="md3-card-elevated">
        <div className="md3-card-header">
          <div className="md3-card-title">
            <Wifi size={18} color="var(--md-primary)" />
            房间内设备 ({devices.length})
          </div>
          <span className="md3-muted">
            时钟偏差 {clockOffsetMs >= 0 ? `+${clockOffsetMs}` : clockOffsetMs}ms
          </span>
        </div>

        {devices.length === 0 ? (
          <div className="md3-muted">暂无在线同步设备，连接服务器后将自动显示。</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {devices.map((d) => {
              const isSelf = d.deviceId === config.deviceId;
              return (
                <div
                  key={d.deviceId}
                  className="md3-card"
                  style={{
                    padding: '12px 14px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
                    <div
                      style={{
                        width: 40,
                        height: 40,
                        borderRadius: 13,
                        background: d.isActive
                          ? 'var(--md-primary-container)'
                          : 'var(--md-surface-container-highest)',
                        color: d.isActive
                          ? 'var(--md-on-primary-container)'
                          : 'var(--md-on-surface-variant)',
                        display: 'grid',
                        placeItems: 'center',
                        flexShrink: 0,
                      }}
                    >
                      <PlatformIcon platform={d.platform} size={19} />
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6, fontSize: 14.5 }}>
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {d.deviceName}
                        </span>
                        {isSelf && (
                          <span className="md3-chip md3-chip-active" style={{ height: 20, fontSize: 10.5, padding: '0 8px' }}>
                            本机
                          </span>
                        )}
                      </div>
                      <div className="md3-muted" style={{ marginTop: 2 }}>
                        {d.isActive ? '正在活跃用眼' : d.connected ? '在线空闲' : '离线'}
                      </div>
                    </div>
                  </div>

                  {!isSelf && (
                    <button
                      className="md3-icon-btn"
                      title="移除该设备"
                      onClick={() => onRemoveDevice(d.deviceId)}
                    >
                      <Trash2 size={18} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      <QRScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onScanned={({ serverUrl: scannedUrl, syncKey: scannedKey }) => {
          applyAndSave(scannedUrl, scannedKey);
        }}
      />
    </>
  );
};
