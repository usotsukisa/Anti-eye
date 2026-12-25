import React from 'react';
import { Eye, Laptop, Settings, Smartphone, Sparkles } from 'lucide-react';
import type { PeerInfo } from '@anti-eye/shared';

export type NavTab = 'dashboard' | 'settings';

interface NavigationShellProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  peer: PeerInfo | null;
  hasUpdate?: boolean;
  onQuickRest: () => void;
  children: React.ReactNode;
}

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: React.ComponentType<{ size?: number }> }> = [
  { id: 'dashboard', label: '护眼', icon: Eye },
  { id: 'settings', label: '设置', icon: Settings },
];

const TAB_TITLES: Record<NavTab, string> = {
  dashboard: '远眺 · FarLook',
  settings: '偏好设置',
};

export const NavigationShell: React.FC<NavigationShellProps> = ({
  activeTab,
  onSelectTab,
  peer,
  hasUpdate = false,
  onQuickRest,
  children,
}) => {
  const peerOnline = Boolean(peer && Date.now() - peer.lastSeenMs < 45_000);

  return (
    <div className="md3-shell">
      {/* Desktop: Material Design 3 NavigationRail */}
      <aside className="md3-rail" aria-label="主导航">
        <div className="md3-rail-brand" title="远眺 · FarLook">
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
                <span className="md3-nav-pill" style={{ position: 'relative' }}>
                  <Icon size={20} />
                  {item.id === 'settings' && hasUpdate && (
                    <span
                      style={{
                        position: 'absolute',
                        top: 5,
                        right: 14,
                        width: 8,
                        height: 8,
                        borderRadius: '50%',
                        background: 'var(--md-error)',
                      }}
                    />
                  )}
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
            {peerOnline && peer && (
              <span
                className="md3-chip md3-chip-active"
                title={`同 Wi-Fi 下自动与 ${peer.deviceName} 接力护眼`}
              >
                {peer.platform === 'android' ? <Smartphone size={13} /> : <Laptop size={13} />}
                局域网接力 · {peer.deviceName}
              </span>
            )}
          </div>
        </header>

        <main className="md3-content">
          <div className="md3-container">{children}</div>
        </main>

        {/* Mobile: Material Design 3 NavigationBar（仅 2 个 Tab，极简顺手） */}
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
                <span className="md3-nav-pill" style={{ position: 'relative' }}>
                  <Icon size={21} />
                  {item.id === 'settings' && hasUpdate && (
                    <span
                      style={{
                        position: 'absolute',
                        top: 5,
                        right: 14,
                        width: 8,
                        height: 8,
                        borderRadius: '50%',
                        background: 'var(--md-error)',
                      }}
                    />
                  )}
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
