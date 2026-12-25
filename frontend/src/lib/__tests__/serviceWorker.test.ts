import { readFileSync } from 'fs';
import { join } from 'path';

type Listener = (event: Record<string, unknown>) => void;

/** Runs public/sw.js against a stub of the service-worker global scope. */
function loadWorker() {
  const listeners: Record<string, Listener> = {};
  const showNotification = jest.fn().mockResolvedValue(undefined);
  const openWindow = jest.fn().mockResolvedValue(undefined);
  const matchAll = jest.fn().mockResolvedValue([]);
  const scope = {
    addEventListener: (type: string, listener: Listener) => {
      listeners[type] = listener;
    },
    registration: { showNotification },
    clients: { openWindow, matchAll, claim: jest.fn() },
    location: { origin: 'https://app.example' },
    skipWaiting: jest.fn(),
  };
  const source = readFileSync(join(__dirname, '../../../public/sw.js'), 'utf8');
  new Function('self', source)(scope);
  return { listeners, showNotification, openWindow, matchAll };
}

function pushEvent(data: unknown) {
  const waits: Promise<unknown>[] = [];
  return {
    event: {
      data: data === undefined ? null : { json: () => data, text: () => String(data) },
      waitUntil: (p: Promise<unknown>) => waits.push(p),
    },
    settled: () => Promise.all(waits),
  };
}

describe('service worker', () => {
  it('shows the notification described by a push payload', async () => {
    const { listeners, showNotification } = loadWorker();
    const { event, settled } = pushEvent({
      title: 'Transaction confirmed',
      body: 'Done',
      tag: 'tx-1',
      url: '/communities/1',
    });

    listeners.push(event);
    await settled();

    expect(showNotification).toHaveBeenCalledWith(
      'Transaction confirmed',
      expect.objectContaining({ body: 'Done', tag: 'tx-1', data: { url: '/communities/1' } })
    );
  });

  it('falls back to defaults for an empty or unreadable payload', async () => {
    const { listeners, showNotification } = loadWorker();
    const { event, settled } = pushEvent(undefined);

    listeners.push(event);
    await settled();

    expect(showNotification).toHaveBeenCalledWith(
      'CoopLumen',
      expect.objectContaining({ body: '', data: { url: '/' } })
    );
  });

  it('refuses to open a notification URL on another origin', async () => {
    const { listeners, showNotification } = loadWorker();
    const { event, settled } = pushEvent({ url: 'https://evil.example/phish' });

    listeners.push(event);
    await settled();

    expect(showNotification.mock.calls[0][1].data).toEqual({ url: '/' });
  });

  it('opens the target when no window is open on click', async () => {
    const { listeners, openWindow } = loadWorker();
    const waits: Promise<unknown>[] = [];
    const close = jest.fn();

    listeners.notificationclick({
      notification: { close, data: { url: '/dashboard' } },
      waitUntil: (p: Promise<unknown>) => waits.push(p),
    });
    await Promise.all(waits);

    expect(close).toHaveBeenCalled();
    expect(openWindow).toHaveBeenCalledWith('/dashboard');
  });

  it('focuses and navigates an open window on click', async () => {
    const { listeners, matchAll, openWindow } = loadWorker();
    const client = { focus: jest.fn().mockResolvedValue(undefined), navigate: jest.fn() };
    matchAll.mockResolvedValue([client]);
    const waits: Promise<unknown>[] = [];

    listeners.notificationclick({
      notification: { close: jest.fn(), data: { url: '/dashboard' } },
      waitUntil: (p: Promise<unknown>) => waits.push(p),
    });
    await Promise.all(waits);

    expect(client.navigate).toHaveBeenCalledWith('/dashboard');
    expect(client.focus).toHaveBeenCalled();
    expect(openWindow).not.toHaveBeenCalled();
  });
});
