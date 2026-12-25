'use client';

import { useEffect } from 'react';
import { SERVICE_WORKER_PATH } from '@/lib/webPush';

/**
 * Registers the service worker that provides offline app-shell caching (and
 * Web Push). Renders nothing.
 *
 * Production only: during `next dev` a caching worker would serve stale
 * assets and hide changes. Registration waits for the window `load` event so
 * it never competes with the page's own first render, and a failure is
 * swallowed: the app works the same without the worker, just not offline.
 */
export function ServiceWorkerRegistration() {
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production') return;
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;

    const register = () => {
      navigator.serviceWorker.register(SERVICE_WORKER_PATH, { scope: '/' }).catch(() => undefined);
    };

    if (document.readyState === 'complete') {
      register();
      return;
    }
    window.addEventListener('load', register, { once: true });
    return () => window.removeEventListener('load', register);
  }, []);

  return null;
}
