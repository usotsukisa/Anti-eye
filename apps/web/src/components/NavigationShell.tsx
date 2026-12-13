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
  onQuickRest: () => void;
  onOpenQr: () => void;
  children: React.ReactNode;
}

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: React.ComponentType<{ size?: number }> }> = [
  { id: 'dashboard', label: '护眼', icon: Eye },
  { id: 'stats', label: '统计', icon: BarChart3 },
  { id: 'devices', label: '设备', icon: Laptop },
  { id: 'settings', label: '设置', icon: Settings },
];

const TAB_TITLES: Record<NavTab, string> = {
  dashboard: 'Anti-Eye 护眼助手',
  stats: '用眼健康统计',
  devices: '跨端无缝接力设备',
  settings: '护眼规则与主题设置',
};

export const NavigationShell: React.FC<NavigationShellProps> = ({
  activeTab,
  onSelectTab,
  connectionStatus,
  rttMs,
  onQuickRest,
  onOpenQr,
  children,
}) => {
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
          <div className="md3-topbar-title">{TAB_TITLES[activeTab]}</div>

          <div className="md3-topbar-actions">
            <span
              className={`md3-chip ${
                connectionStatus === 'connected'
                  ? 'md3-chip-active'
                  : connectionStatus === 'offline'
                    ? 'md3-chip-warn'
                    : ''
              }`}
              title="跨端实时同步通道状态"
            >
              {connectionStatus === 'connected' ? <Wifi size={14} /> : <WifiOff size={14} />}
              {connectionStatus === 'connected'
                ? `已同步${rttMs !== null ? ` · ${rttMs}ms` : ''}`
                : connectionStatus === 'connecting'
                  ? '连接中…'
                  : '离线模式'}
            </span>

            <button className="md3-icon-btn" onClick={onOpenQr} title="Android 手机扫码连接">
              <QrCode size={20} />
            </button>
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
                  <Icon size={20} />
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
