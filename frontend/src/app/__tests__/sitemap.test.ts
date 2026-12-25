import sitemap from '../sitemap';

describe('sitemap', () => {
  const saved = process.env.NEXT_PUBLIC_APP_URL;
  const fetchMock = jest.fn();

  beforeEach(() => {
    process.env.NEXT_PUBLIC_APP_URL = 'https://coop.example';
    global.fetch = fetchMock as unknown as typeof fetch;
    fetchMock.mockReset();
  });

  afterEach(() => {
    process.env.NEXT_PUBLIC_APP_URL = saved;
  });

  it('lists the static pages and each community from the API', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ data: [{ id: 'c1', updatedAt: '2026-01-02T00:00:00Z' }, { id: 'c2' }] }),
    });

    const urls = (await sitemap()).map((entry) => entry.url);

    expect(urls).toEqual([
      'https://coop.example/',
      'https://coop.example/communities',
      'https://coop.example/communities/c1',
      'https://coop.example/communities/c2',
    ]);
  });

  it('still lists the static pages when the API is unreachable', async () => {
    fetchMock.mockRejectedValue(new Error('offline'));

    const urls = (await sitemap()).map((entry) => entry.url);

    expect(urls).toEqual(['https://coop.example/', 'https://coop.example/communities']);
  });
});
