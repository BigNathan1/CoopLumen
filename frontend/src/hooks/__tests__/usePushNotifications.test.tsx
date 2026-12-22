import { act, renderHook, waitFor } from '@testing-library/react';
import { usePushNotifications } from '../usePushNotifications';

const originalNotification = Object.getOwnPropertyDescriptor(window, 'Notification');
const originalPushManager = Object.getOwnPropertyDescriptor(window, 'PushManager');
const originalServiceWorker = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker');

interface Setup {
  permission?: NotificationPermission;
  requestResult?: NotificationPermission;
  registered?: boolean;
  subscribed?: boolean;
}

function installPush({
  permission = 'default',
  requestResult = 'granted',
  registered = false,
  subscribed = false,
}: Setup = {}) {
  const subscription = { unsubscribe: jest.fn().mockResolvedValue(true) };
  const pushManager = {
    getSubscription: jest.fn().mockResolvedValue(subscribed ? subscription : null),
    subscribe: jest.fn().mockResolvedValue(subscription),
  };
  const registration = { pushManager, unregister: jest.fn().mockResolvedValue(true) };

  Object.defineProperty(window, 'Notification', {
    configurable: true,
    value: { permission, requestPermission: jest.fn().mockResolvedValue(requestResult) },
  });
  Object.defineProperty(window, 'PushManager', { configurable: true, value: class {} });
  const serviceWorker = {
    register: jest.fn().mockResolvedValue(registration),
    getRegistration: jest.fn().mockResolvedValue(registered ? registration : undefined),
    ready: Promise.resolve(registration),
  };
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: serviceWorker });

  return { pushManager, registration, serviceWorker, subscription };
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

describe('usePushNotifications', () => {
  it('reports unsupported browsers', () => {
    delete (window as unknown as Record<string, unknown>).PushManager;

    const { result } = renderHook(() => usePushNotifications());

    expect(result.current.supported).toBe(false);
    expect(result.current.enabled).toBe(false);
  });

  it('starts enabled when permission is granted and a worker is registered', async () => {
    installPush({ permission: 'granted', registered: true });

    const { result } = renderHook(() => usePushNotifications());

    await waitFor(() => expect(result.current.enabled).toBe(true));
    expect(result.current.supported).toBe(true);
  });

  it('with a VAPID key, only counts an existing subscription as enabled', async () => {
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = 'AQID';
    installPush({ permission: 'granted', registered: true, subscribed: false });

    const { result } = renderHook(() => usePushNotifications());

    await waitFor(() => expect(result.current.supported).toBe(true));
    expect(result.current.enabled).toBe(false);
  });

  it('enable asks permission, registers the worker and subscribes with the VAPID key', async () => {
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = 'AQID';
    const { pushManager, serviceWorker } = installPush();
    const { result } = renderHook(() => usePushNotifications());
    await waitFor(() => expect(result.current.supported).toBe(true));

    await act(async () => {
      await result.current.enable();
    });

    expect(serviceWorker.register).toHaveBeenCalledWith('/sw.js');
    expect(pushManager.subscribe).toHaveBeenCalledWith({
      userVisibleOnly: true,
      applicationServerKey: new Uint8Array([1, 2, 3]),
    });
    expect(result.current.enabled).toBe(true);
    expect(result.current.error).toBeNull();
  });

  it('enable without a VAPID key registers the worker but does not subscribe', async () => {
    const { pushManager, serviceWorker } = installPush();
    const { result } = renderHook(() => usePushNotifications());
    await waitFor(() => expect(result.current.supported).toBe(true));

    await act(async () => {
      await result.current.enable();
    });

    expect(serviceWorker.register).toHaveBeenCalled();
    expect(pushManager.subscribe).not.toHaveBeenCalled();
    expect(result.current.enabled).toBe(true);
  });

  it('stays off and explains when permission is denied', async () => {
    const { serviceWorker } = installPush({ requestResult: 'denied' });
    const { result } = renderHook(() => usePushNotifications());
    await waitFor(() => expect(result.current.supported).toBe(true));

    await act(async () => {
      await result.current.enable();
    });

    expect(serviceWorker.register).not.toHaveBeenCalled();
    expect(result.current.enabled).toBe(false);
    expect(result.current.permission).toBe('denied');
    expect(result.current.error).toMatch(/blocked/i);
  });

  it('reports a registration failure', async () => {
    const { serviceWorker } = installPush();
    serviceWorker.register.mockRejectedValue(new Error('SecurityError'));
    const { result } = renderHook(() => usePushNotifications());
    await waitFor(() => expect(result.current.supported).toBe(true));

    await act(async () => {
      await result.current.enable();
    });

    expect(result.current.enabled).toBe(false);
    expect(result.current.error).toBe('SecurityError');
  });

  it('disable unsubscribes and unregisters the worker', async () => {
    const { registration, subscription } = installPush({
      permission: 'granted',
      registered: true,
      subscribed: true,
    });
    const { result } = renderHook(() => usePushNotifications());
    await waitFor(() => expect(result.current.enabled).toBe(true));

    await act(async () => {
      await result.current.disable();
    });

    expect(subscription.unsubscribe).toHaveBeenCalled();
    expect(registration.unregister).toHaveBeenCalled();
    expect(result.current.enabled).toBe(false);
  });
});
