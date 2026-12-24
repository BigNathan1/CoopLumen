import { useCallback, useEffect, useState } from 'react';
import {
  currentPermission,
  getExistingSubscription,
  getVapidPublicKey,
  isPushSupported,
  registerServiceWorker,
  urlBase64ToUint8Array,
  type PushPermission,
} from '@/lib/webPush';

export interface PushNotificationsState {
  /** False when the browser lacks service workers, push or notifications. */
  supported: boolean;
  permission: PushPermission;
  /** True once notifications are on for this browser. */
  enabled: boolean;
  busy: boolean;
  error: string | null;
  enable: () => Promise<void>;
  disable: () => Promise<void>;
}

/**
 * Turns transaction-confirmation notifications on or off for this browser.
 *
 * Enabling asks for notification permission, registers the service worker and,
 * when `NEXT_PUBLIC_VAPID_PUBLIC_KEY` is set, subscribes to push so the
 * browser can receive server-sent messages. Without a VAPID key, notifications
 * are still shown for transactions confirmed in this app.
 */
export function usePushNotifications(): PushNotificationsState {
  const [supported, setSupported] = useState(false);
  const [permission, setPermission] = useState<PushPermission>('unsupported');
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const isSupported = isPushSupported();
    setSupported(isSupported);
    setPermission(currentPermission());
    if (!isSupported) return undefined;

    void (async () => {
      try {
        const registration = await navigator.serviceWorker.getRegistration('/sw.js');
        if (cancelled || !registration) return;
        // With a VAPID key, "enabled" means subscribed; without one, it means a worker is registered.
        const active = getVapidPublicKey() ? Boolean(await getExistingSubscription()) : true;
        if (!cancelled) setEnabled(active && currentPermission() === 'granted');
      } catch {
        // Leave notifications off if the worker state cannot be read.
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  const enable = useCallback(async () => {
    if (!isPushSupported()) return;
    setBusy(true);
    setError(null);
    try {
      const result = await Notification.requestPermission();
      setPermission(result);
      if (result !== 'granted') {
        setError(
          result === 'denied'
            ? 'Notifications are blocked. Allow them in your browser settings to turn this on.'
            : 'Notification permission was not granted.'
        );
        return;
      }

      const registration = await registerServiceWorker();
      await navigator.serviceWorker.ready;

      const vapidKey = getVapidPublicKey();
      if (vapidKey) {
        const existing = await registration.pushManager.getSubscription();
        if (!existing) {
          await registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(vapidKey),
          });
        }
      }
      setEnabled(true);
    } catch (caught) {
      setError(
        caught instanceof Error && caught.message
          ? caught.message
          : 'Could not turn on notifications. Please try again.'
      );
    } finally {
      setBusy(false);
    }
  }, []);

  const disable = useCallback(async () => {
    if (!isPushSupported()) return;
    setBusy(true);
    setError(null);
    try {
      const registration = await navigator.serviceWorker.getRegistration('/sw.js');
      const subscription = await registration?.pushManager.getSubscription();
      await subscription?.unsubscribe();
      await registration?.unregister();
      setEnabled(false);
    } catch (caught) {
      setError(
        caught instanceof Error && caught.message
          ? caught.message
          : 'Could not turn off notifications. Please try again.'
      );
    } finally {
      setBusy(false);
    }
  }, []);

  return { supported, permission, enabled, busy, error, enable, disable };
}
