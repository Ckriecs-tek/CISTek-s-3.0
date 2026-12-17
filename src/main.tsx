import { createRoot } from 'react-dom/client';
import { Capacitor } from '@capacitor/core';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import './index.css';

const isNativeApp =
  (() => {
    try {
      return Capacitor.isNativePlatform();
    } catch {
      return false;
    }
  })() ||
  Boolean(
    typeof window !== 'undefined' &&
      (window as unknown as { cistekDesktop?: { isDesktop?: boolean } }).cistekDesktop?.isDesktop
  );

if (isNativeApp) {
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    navigator.serviceWorker
      .getRegistrations()
      .then((regs) => Promise.all(regs.map((r) => r.unregister())))
      .catch(() => {});
  }
} else {
  registerSW({ immediate: true });
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);
