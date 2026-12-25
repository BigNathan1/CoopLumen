import {
  currentPermission,
  getVapidPublicKey,
  isPushSupported,
  notifyTransactionConfirmed,
  urlBase64ToUint8Array,
} from '../webPush';

const originalNotification = Object.getOwnPropertyDescriptor(window, 'Notification');
const originalPushManager = Object.getOwnPropertyDescriptor(window, 'PushManager');
const originalServiceWorker = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker');

function installPush({
  permission = 'granted',
  registration,
}: {
  permission?: NotificationPermission;
  registration?: Partial<ServiceWorkerRegistration> | undefined;
} = {}) {
  Object.defineProperty(window, 'Notification', {
    configurable: true,
    value: { permission },
  });
  Object.defineProperty(window, 'PushManager', { configurable: true, value: class {} });
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: { getRegistration: jest.fn().mockResolvedValue(registration) },
  });
}

function restore(target: object, key: string, descriptor?: PropertyDescriptor) {
  if (descriptor) Object.defineProperty(target, key, descriptor);
  else delete (target as Record<string, unknown>)[key];
}

afterEach(() => {
  restore(window, 'Notification', originalNotification);
  restore(window, 'PushManager', originalPushManager);
  restore(navigator, 'serviceWorker', originalServiceWorker);
  delete process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
});

describe('urlBase64ToUint8Array', () => {
  it('decodes URL-safe base64 with and without padding', () => {
    expect(Array.from(urlBase64ToUint8Array('AQID'))).toEqual([1, 2, 3]);
    expect(Array.from(urlBase64ToUint8Array('AQI'))).toEqual([1, 2]);
    // "-" and "_" are the URL-safe forms of "+" and "/".
    expect(Array.from(urlBase64ToUint8Array('-_8'))).toEqual([251, 255]);
  });
});

describe('getVapidPublicKey', () => {
  it('is null when unset or blank and trimmed when set', () => {
    expect(getVapidPublicKey()).toBeNull();
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = '   ';
    expect(getVapidPublicKey()).toBeNull();
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = ' key ';
    expect(getVapidPublicKey()).toBe('key');
  });
});

describe('feature detection', () => {
  it('reports unsupported in a browser without push', () => {
    delete (window as unknown as Record<string, unknown>).PushManager;
    expect(isPushSupported()).toBe(false);
    expect(currentPermission()).toBe('unsupported');
  });

  it('reports the notification permission when supported', () => {
    installPush({ permission: 'denied' });
    expect(isPushSupported()).toBe(true);
    expect(currentPermission()).toBe('denied');
  });
});

describe('notifyTransactionConfirmed', () => {
  const hash = 'a'.repeat(8) + 'b'.repeat(48) + 'c'.repeat(8);

  it('shows a notification through the service worker when permitted', async () => {
    const showNotification = jest.fn().mockResolvedValue(undefined);
    installPush({ registration: { showNotification } });

    await notifyTransactionConfirmed(hash);

    expect(showNotification).toHaveBeenCalledWith(
      'Transaction confirmed',
      expect.objectContaining({
        tag: `tx-${hash}`,
        body: expect.stringContaining('aaaaaaaa…cccccccc'),
      })
    );
  });

  it('does nothing without permission', async () => {
    const showNotification = jest.fn();
    installPush({ permission: 'default', registration: { showNotification } });

    await notifyTransactionConfirmed(hash);

    expect(showNotification).not.toHaveBeenCalled();
  });

  it('does nothing when the worker is not registered', async () => {
    installPush({ registration: undefined });

    await expect(notifyTransactionConfirmed(hash)).resolves.toBeUndefined();
  });

  it('never throws when showing the notification fails', async () => {
    installPush({
      registration: { showNotification: jest.fn().mockRejectedValue(new Error('x')) },
    });

    await expect(notifyTransactionConfirmed(hash)).resolves.toBeUndefined();
  });
});
