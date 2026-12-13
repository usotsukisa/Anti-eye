import React, { useState } from 'react';
import {
  Check,
  Laptop,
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

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    onSaveConfig({
      ...config,
      deviceName: deviceName.trim() || config.deviceName,
      serverUrl: serverUrl.trim().replace(/\/+$/, ''),
      syncKey: syncKey.trim() || 'my-anti-eye-room',
    });
    setSavedToast(true);
    setTimeout(() => setSavedToast(false), 2000);
  };

  return (
    <>
      {/* 桌面端显示“手机扫码配对”横幅；手机端显示“连接状态摘要” */}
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
                手机端输入下方局域网地址或扫码即可与本机实时接力。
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
          style={{ display: 'flex', alignItems: 'center', gap: 12 }}
        >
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
                : '连接 Windows 电脑开启无缝接力'}
            </div>
            <div style={{ fontSize: 12.5, opacity: 0.85, marginTop: 2 }}>
              {connectionStatus === 'connected'
                ? `延迟 ${rttMs ?? 0}ms · 离开电脑刷手机将自动接续倒计时`
                : '在电脑端「连接」页查看局域网地址，填入下方保存即可。'}
            </div>
          </div>
        </section>
      )}

      {/* 手机端把“连接配置”前置在最上方，方便直接操作 */}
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
    </>
  );
};
