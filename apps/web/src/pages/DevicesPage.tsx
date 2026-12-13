import React, { useState } from 'react';
import {
  Check,
  Link2,
  QrCode,
  RefreshCw,
  Server,
  Smartphone,
  Trash2,
  Wifi,
} from 'lucide-react';
import type { DevicePresence } from '@anti-eye/shared';
import type { LocalClientConfig } from '../services/platform';
import type { ConnectionStatus } from '../services/syncClient';
import { PlatformIcon } from './DashboardPage';

interface DevicesPageProps {
  devices: DevicePresence[];
  config: LocalClientConfig;
  connectionStatus: ConnectionStatus;
  rttMs: number | null;
  clockOffsetMs: number;
  lanUrls: string[];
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
  onSaveConfig,
  onRemoveDevice,
  onOpenQr,
  onReconnect,
}) => {
  const [deviceName, setDeviceName] = useState(config.deviceName);
  const [serverUrl, setServerUrl] = useState(config.serverUrl);
  const [syncKey, setSyncKey] = useState(config.syncKey);
  const [savedToast, setSavedToast] = useState(false);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    onSaveConfig({
      ...config,
      deviceName: deviceName.trim() || config.deviceName,
      serverUrl: serverUrl.trim().replace(/\/+$/, '') || config.serverUrl,
      syncKey: syncKey.trim() || config.syncKey,
    });
    setSavedToast(true);
    setTimeout(() => setSavedToast(false), 1800);
  };

  return (
    <>
      {/* 快速配对横幅 */}
      <section className="md3-card-tonal" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <div
            style={{
              width: 48,
              height: 48,
              borderRadius: 16,
              background: 'var(--md-primary)',
              color: 'var(--md-on-primary)',
              display: 'grid',
              placeItems: 'center',
              flexShrink: 0,
            }}
          >
            <Smartphone size={24} />
          </div>
          <div>
            <div style={{ fontWeight: 700, fontSize: 16 }}>把 Android 手机接入无缝护眼接力</div>
            <div style={{ fontSize: 13, opacity: 0.85, marginTop: 2 }}>
              扫码即可自动配对同一房间，离开电脑刷手机时自动接续倒计时，无需手动操作。
            </div>
          </div>
        </div>
        <button className="md3-btn md3-btn-filled" onClick={onOpenQr}>
          <QrCode size={18} />
          展示配对二维码
        </button>
      </section>

      {/* 已绑定设备列表 */}
      <section className="md3-card-elevated">
        <div className="md3-card-header">
          <div className="md3-card-title">
            <Wifi size={18} color="var(--md-primary)" />
            房间内设备 ({devices.length})
          </div>
          <span className="md3-muted">
            时钟校准偏差: {clockOffsetMs >= 0 ? `+${clockOffsetMs}` : clockOffsetMs}ms
          </span>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {devices.map((d) => {
            const isSelf = d.deviceId === config.deviceId;
            return (
              <div
                key={d.deviceId}
                className="md3-card"
                style={{
                  padding: '14px 16px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <div
                    style={{
                      width: 42,
                      height: 42,
                      borderRadius: 14,
                      background: d.isActive ? 'var(--md-primary-container)' : 'var(--md-surface-container-highest)',
                      color: d.isActive ? 'var(--md-on-primary-container)' : 'var(--md-on-surface-variant)',
                      display: 'grid',
                      placeItems: 'center',
                    }}
                  >
                    <PlatformIcon platform={d.platform} size={20} />
                  </div>
                  <div>
                    <div style={{ fontWeight: 600, display: 'flex', alignItems: 'center', gap: 8 }}>
                      {d.deviceName}
                      {isSelf && <span className="md3-chip md3-chip-active" style={{ height: 22, fontSize: 11 }}>本机</span>}
                    </div>
                    <div className="md3-muted" style={{ marginTop: 2 }}>
                      平台: {d.platform.toUpperCase()} · 状态:{' '}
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
      </section>

      {/* 同步服务器配置表单 */}
      <section className="md3-card-elevated">
        <div className="md3-card-header">
          <div className="md3-card-title">
            <Server size={18} color="var(--md-primary)" />
            同步服务器与房间密钥
          </div>
          <button className="md3-btn md3-btn-text" style={{ height: 34 }} onClick={onReconnect}>
            <RefreshCw size={15} />
            重连 ({connectionStatus === 'connected' ? `${rttMs ?? 0}ms` : connectionStatus})
          </button>
        </div>

        <form onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div>
            <label className="md3-muted" style={{ display: 'block', marginBottom: 6 }}>
              本机设备名称
            </label>
            <input
              className="md3-input"
              value={deviceName}
              onChange={(e) => setDeviceName(e.target.value)}
              placeholder="例如：我的 Windows 笔记本 / 小米 15"
            />
          </div>

          <div className="grid-2">
            <div>
              <label className="md3-muted" style={{ display: 'block', marginBottom: 6 }}>
                同步服务器地址（局域网或公网云端）
              </label>
              <input
                className="md3-input"
                value={serverUrl}
                onChange={(e) => setServerUrl(e.target.value)}
                placeholder="http://192.168.1.x:3847 或 https://your-cloud.app"
              />
            </div>

            <div>
              <label className="md3-muted" style={{ display: 'block', marginBottom: 6 }}>
                私人同步密钥（Windows 与 Android 保持一致）
              </label>
              <input
                className="md3-input"
                value={syncKey}
                onChange={(e) => setSyncKey(e.target.value)}
                placeholder="输入自定义口令"
              />
            </div>
          </div>

          {lanUrls.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
              <span className="md3-muted" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <Link2 size={14} /> 当前局域网可用地址:
              </span>
              {lanUrls.map((u) => (
                <span key={u} className="md3-chip" style={{ height: 26, fontSize: 12 }}>
                  {u}
                </span>
              ))}
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 4 }}>
            <button type="submit" className="md3-btn md3-btn-filled">
              {savedToast ? <Check size={17} /> : null}
              {savedToast ? '已保存并重新同步' : '保存连接配置'}
            </button>
          </div>
        </form>
      </section>
    </>
  );
};
