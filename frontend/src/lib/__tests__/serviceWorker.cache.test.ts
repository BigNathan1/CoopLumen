import { readFileSync } from 'fs';
import { join } from 'path';

type Listener = (event: Record<string, unknown>) => void;

class FakeResponse {
  constructor(
    public body: string,
    public init: { status?: number; headers?: Record<string, string> } = {}
  ) {}
  status = this.init.status ?? 200;
  type = 'basic';
  clone() {
    return new FakeResponse(this.body, this.init);
  }
}

/** In-memory stand-in for CacheStorage, enough for the worker's use of it. */
function makeCaches() {
  const stores = new Map<string, Map<string, FakeResponse>>();
  const store = (name: string) => {
    if (!stores.has(name)) stores.set(name, new Map());
    return stores.get(name)!;
  };
  const keyOf = (req: unknown) => (typeof req === 'string' ? req : (req as { url: string }).url);
  const pathOf = (key: string) => (key.startsWith('http') ? new URL(key).pathname : key);
  const handle = (name: string) => ({
    add: jest.fn(async (url: string) => {
      const res = await fetchMock(url);
      if (res.status !== 200) throw new Error(`bad status for ${url}`);
      store(name).set(pathOf(url), res);
    }),
    put: jest.fn(async (req: unknown, res: FakeResponse) => {
      store(name).set(pathOf(keyOf(req)), res);
    }),
    match: jest.fn(async (req: unknown) => store(name).get(pathOf(keyOf(req)))),
  });
  return {
    stores,
    open: jest.fn(async (name: string) => handle(name)),
    keys: jest.fn(async () => [...stores.keys()]),
    delete: jest.fn(async (name: string) => stores.delete(name)),
    match: jest.fn(async (req: unknown, opts?: { cacheName?: string }) =>
      opts?.cacheName ? store(opts.cacheName).get(pathOf(keyOf(req))) : undefined
    ),
  };
}

let fetchMock: jest.Mock;

function loadWorker() {
  const listeners: Record<string, Listener> = {};
  const caches = makeCaches();
  fetchMock = jest.fn(async () => new FakeResponse('ok'));
  const skipWaiting = jest.fn().mockResolvedValue(undefined);
  const claim = jest.fn().mockResolvedValue(undefined);
  const scope = {
    addEventListener: (type: string, listener: Listener) => {
      listeners[type] = listener;
    },
    registration: { showNotification: jest.fn() },
    clients: { claim, matchAll: jest.fn(), openWindow: jest.fn() },
    location: { origin: 'https://app.example' },
    skipWaiting,
  };
  const source = readFileSync(join(__dirname, '../../../public/sw.js'), 'utf8');
  new Function('self', 'caches', 'fetch', 'Response', source)(
    scope,
    caches,
    (...args: unknown[]) => fetchMock(...args),
    FakeResponse
  );
  return { listeners, caches, skipWaiting, claim };
}

function lifecycle(listener: Listener) {
  const waits: Promise<unknown>[] = [];
  listener({ waitUntil: (p: Promise<unknown>) => waits.push(p) });
  return Promise.all(waits);
}

function fetchEvent(url: string, init: { method?: string; mode?: string } = {}) {
  let responded: Promise<unknown> | undefined;
  const event = {
    request: {
      url: `https://app.example${url}`.replace('https://app.example/https', 'https'),
      method: init.method ?? 'GET',
      mode: init.mode ?? 'no-cors',
    },
    respondWith: (p: Promise<unknown>) => {
      responded = p;
    },
  };
  return { event, response: () => responded };
}

describe('service worker offline caching', () => {
  it('precaches the offline page and shell files on install, then activates immediately', async () => {
    const { listeners, caches, skipWaiting } = loadWorker();

    await lifecycle(listeners.install);

    const shell = caches.stores.get('cooplumen-shell-v1')!;
    expect([...shell.keys()]).toEqual(
      expect.arrayContaining(['/offline.html', '/manifest.webmanifest', '/icons/icon-192.png'])
    );
    expect(skipWaiting).toHaveBeenCalled();
  });

  it('still installs when an optional shell file is unavailable', async () => {
    const { listeners, caches, skipWaiting } = loadWorker();
    fetchMock.mockImplementation(async (url: string) =>
      url === '/manifest.webmanifest'
        ? new FakeResponse('', { status: 404 })
        : new FakeResponse('ok')
    );

    await lifecycle(listeners.install);

    expect(caches.stores.get('cooplumen-shell-v1')!.has('/offline.html')).toBe(true);
    expect(skipWaiting).toHaveBeenCalled();
  });

  it('fails the install when the offline page itself cannot be cached', async () => {
    const { listeners } = loadWorker();
    fetchMock.mockResolvedValue(new FakeResponse('', { status: 500 }));

    await expect(lifecycle(listeners.install)).rejects.toThrow();
  });

  it('deletes caches from older versions on activate and leaves other sites alone', async () => {
    const { listeners, caches, claim } = loadWorker();
    caches.stores.set('cooplumen-shell-v0', new Map());
    caches.stores.set('cooplumen-assets-v0', new Map());
    caches.stores.set('cooplumen-shell-v1', new Map());
    caches.stores.set('someone-elses-cache', new Map());

    await lifecycle(listeners.activate);

    expect([...caches.stores.keys()].sort()).toEqual(['cooplumen-shell-v1', 'someone-elses-cache']);
    expect(claim).toHaveBeenCalled();
  });

  it('serves a hashed static asset from cache without hitting the network twice', async () => {
    const { listeners, caches } = loadWorker();
    const first = fetchEvent('/_next/static/chunks/app.abc123.js');
    listeners.fetch(first.event);
    await first.response();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(
      caches.stores.get('cooplumen-assets-v1')!.has('/_next/static/chunks/app.abc123.js')
    ).toBe(true);

    const second = fetchEvent('/_next/static/chunks/app.abc123.js');
    listeners.fetch(second.event);
    await second.response();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not cache a failed asset response', async () => {
    const { listeners, caches } = loadWorker();
    fetchMock.mockResolvedValue(new FakeResponse('nope', { status: 500 }));
    const { event, response } = fetchEvent('/_next/static/chunks/broken.js');

    listeners.fetch(event);
    const res = (await response()) as FakeResponse;

    expect(res.status).toBe(500);
    expect(
      caches.stores.get('cooplumen-assets-v1')?.has('/_next/static/chunks/broken.js')
    ).toBeFalsy();
  });

  it('falls back to the offline page when a navigation fails', async () => {
    const { listeners, caches } = loadWorker();
    await lifecycle(listeners.install);
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    const { event, response } = fetchEvent('/communities', { mode: 'navigate' });

    listeners.fetch(event);
    const res = (await response()) as FakeResponse;

    expect(res).toBe(caches.stores.get('cooplumen-shell-v1')!.get('/offline.html'));
  });

  it('returns the live page when a navigation succeeds, and does not cache it', async () => {
    const { listeners, caches } = loadWorker();
    const { event, response } = fetchEvent('/dashboard', { mode: 'navigate' });

    listeners.fetch(event);
    const res = (await response()) as FakeResponse;

    expect(res.body).toBe('ok');
    expect(caches.stores.get('cooplumen-assets-v1')?.size ?? 0).toBe(0);
  });

  it.each([
    ['an API call', '/api/v1/communities', {}],
    ['a non-GET request', '/_next/static/chunks/app.js', { method: 'POST' }],
    ['an uncacheable same-origin path', '/some/data.json', {}],
    ['another origin', 'https://cdn.example/_next/static/x.js', {}],
  ])('does not intercept %s', (_label, url, init) => {
    const { listeners } = loadWorker();
    const { event, response } = fetchEvent(url, init);

    listeners.fetch(event);

    expect(response()).toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
