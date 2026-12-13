import React from 'react';
import {
  BarChart3,
  Eye,
  Laptop,
  QrCode,
  Settings,
  Sparkles,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type { ConnectionStatus } from '../services/syncClient';

export type NavTab = 'dashboard' | 'stats' | 'devices' | 'settings';

interface NavigationShellProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  connectionStatus: ConnectionStatus;
  rttMs: number | null;
  isDesktop: boolean;
  hasServerUrl: boolean;
  onQuickRest: () => void;
  onOpenQr: () => void;
  children: React.ReactNode;
}

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: React.ComponentType<{ size?: number }> }> = [
  { id: 'dashboard', label: '护眼', icon: Eye },
  { id: 'stats', label: '统计', icon: BarChart3 },
  { id: 'devices', label: '连接', icon: Laptop },
  { id: 'settings', label: '设置', icon: Settings },
];

const TAB_TITLES: Record<NavTab, string> = {
  dashboard: 'Anti-Eye',
  stats: '护眼统计',
  devices: '跨端连接',
  settings: '偏好设置',
};

export const NavigationShell: React.FC<NavigationShellProps> = ({
  activeTab,
  onSelectTab,
  connectionStatus,
  rttMs,
  isDesktop,
  hasServerUrl,
  onQuickRest,
  onOpenQr,
  children,
}) => {
  const statusText =
    connectionStatus === 'connected'
      ? isDesktop && rttMs !== null
        ? `已同步 · ${rttMs}ms`
        : '已同步'
      : connectionStatus === 'connecting'
        ? '连接中'
        : hasServerUrl
          ? '离线'
          : '单机';

  return (
    <div className="md3-shell">
      {/* Desktop: Material Design 3 NavigationRail */}
      <aside className="md3-rail" aria-label="主导航">
        <div className="md3-rail-brand" title="Anti-Eye">
          <Eye size={24} />
        </div>

        <button className="md3-rail-fab" onClick={onQuickRest} title="立即远眺休息">
          <Sparkles size={22} />
        </button>

        <nav className="md3-rail-nav">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                className={`md3-nav-item ${active ? 'active' : ''}`}
                onClick={() => onSelectTab(item.id)}
              >
                <span className="md3-nav-pill">
                  <Icon size={20} />
                </span>
                <span className="md3-nav-label">{item.label}</span>
              </button>
            );
          })}
        </nav>
      </aside>

      {/* Main Column */}
      <div className="md3-main-col">
        <header className="md3-topbar">
          <div className="md3-topbar-left">
            <div className="md3-topbar-title">{TAB_TITLES[activeTab]}</div>
          </div>

          <div className="md3-topbar-actions">
            <button
              type="button"
              onClick={() => onSelectTab('devices')}
              className={`md3-chip ${
                connectionStatus === 'connected'
                  ? 'md3-chip-active'
                  : connectionStatus === 'offline' && hasServerUrl
                    ? 'md3-chip-warn'
                    : ''
              }`}
              style={{ cursor: 'pointer', border: 'none' }}
              title="点击查看跨端同步状态"
            >
              {connectionStatus === 'connected' ? <Wifi size={13} /> : <WifiOff size={13} />}
              {statusText}
            </button>

            {isDesktop && (
              <button className="md3-icon-btn" onClick={onOpenQr} title="Android 手机扫码连接">
                <QrCode size={20} />
              </button>
            )}
          </div>
        </header>

        <main className="md3-content">
          <div className="md3-container">{children}</div>
        </main>

        {/* Mobile: Material Design 3 NavigationBar */}
        <nav className="md3-bottom-bar" aria-label="底部导航">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                className={`md3-nav-item ${active ? 'active' : ''}`}
                onClick={() => onSelectTab(item.id)}
              >
                <span className="md3-nav-pill">
                  <Icon size={21} />
                </span>
                <span className="md3-nav-label">{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>
    </div>
  );
};
