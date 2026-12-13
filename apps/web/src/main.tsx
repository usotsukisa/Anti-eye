import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import './theme/styles.css';

// 注册 Android PWA Service Worker（仅在非 Electron 环境启用）
if ('serviceWorker' in navigator && !window.antiEyeDesktop) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
