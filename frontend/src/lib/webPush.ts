/**
 * Browser-side Web Push helpers: feature detection, service-worker
 * registration, VAPID key conversion, and the transaction-confirmation
 * notification. Everything here is safe to call on the server or in a browser
 * without push support: it reports "unsupported" instead of throwing.
 */

export const SERVICE_WORKER_PATH = '/sw.js';

export type PushPermission = NotificationPermission | 'unsupported';

/** True when the browser can register a worker, subscribe to push and show notifications. */
export function isPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

export function currentPermission(): PushPermission {
  return isPushSupported() ? Notification.permission : 'unsupported';
}

/** Public VAPID key from the environment, or null when push delivery is not configured. */
export function getVapidPublicKey(): string | null {
  const key = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim();
  return key ? key : null;
}

/** Converts a URL-safe base64 VAPID key to the bytes `pushManager.subscribe` expects. */
export function urlBase64ToUint8Array(base64Url: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64Url.length % 4)) % 4);
  const base64 = (base64Url + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

export function registerServiceWorker(): Promise<ServiceWorkerRegistration> {
  return navigator.serviceWorker.register(SERVICE_WORKER_PATH);
}

/** The existing push subscription, if the worker is registered and subscribed. */
export async function getExistingSubscription(): Promise<PushSubscription | null> {
  if (!isPushSupported()) return null;
  const registration = await navigator.serviceWorker.getRegistration(SERVICE_WORKER_PATH);
  return registration ? registration.pushManager.getSubscription() : null;
}

/**
 * Shows a "transaction confirmed" notification through the service worker.
 * Does nothing unless the user has granted permission, and never throws: a
 * failed notification must not turn a confirmed transaction into an error.
 */
export async function notifyTransactionConfirmed(hash: string): Promise<void> {
  try {
    if (currentPermission() !== 'granted') return;
    const registration = await navigator.serviceWorker.getRegistration(SERVICE_WORKER_PATH);
    if (!registration) return;
    await registration.showNotification('Transaction confirmed', {
      body: `Transaction ${hash.slice(0, 8)}…${hash.slice(-8)} was confirmed on the Stellar network.`,
      tag: `tx-${hash}`,
      icon: '/icons/icon-192.png',
      data: { url: '/dashboard' },
    });
  } catch {
    // Notifications are best effort.
  }
}
