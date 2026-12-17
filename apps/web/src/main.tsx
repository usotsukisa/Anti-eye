import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { applyMd3Theme } from './theme/md3';
import './theme/styles.css';

// 首帧立即应用默认 MD3 变量，彻底杜绝首屏闪烁或空白
applyMd3Theme('sage', 'system');

const isCapacitor = Boolean(window.Capacitor?.isNativePlatform?.());

// 切勿在 Capacitor Android WebView 内注册 Service Worker（会导致升级覆盖安装后缓存旧 bundle 白屏）
if (isCapacitor || window.antiEyeDesktop) {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker
      .getRegistrations()
      .then((regs) => regs.forEach((r) => r.unregister()))
      .catch(() => {});
  }
  if ('caches' in window) {
    caches
      .keys()
      .then((keys) => keys.forEach((k) => caches.delete(k)))
      .catch(() => {});
  }
} else if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

interface ErrorBoundaryState {
  error: Error | null;
}

class RootErrorBoundary extends React.Component<{ children: React.ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div
          style={{
            minHeight: '100vh',
            padding: 24,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 14,
            background: '#F6FBF4',
            color: '#181D19',
            fontFamily: 'sans-serif',
            textAlign: 'center',
          }}
        >
          <h2 style={{ margin: 0 }}>远眺 · FarLook 界面加载遇到一点小问题</h2>
          <p style={{ margin: 0, fontSize: 13, color: '#414942', maxWidth: 360, wordBreak: 'break-word' }}>
            {String(this.state.error?.message || this.state.error)}
          </p>
          <button
            style={{
              border: 'none',
              borderRadius: 999,
              padding: '10px 22px',
              background: '#2A6A4C',
              color: '#FFFFFF',
              fontWeight: 600,
              cursor: 'pointer',
            }}
            onClick={() => {
              try {
                localStorage.clear();
              } catch {
                // ignore
              }
              window.location.reload();
            }}
          >
            重置本地缓存并重试
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <RootErrorBoundary>
      <App />
    </RootErrorBoundary>
  </React.StrictMode>,
);
