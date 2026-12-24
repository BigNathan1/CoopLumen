import type { NextConfig } from 'next';

describe('Next.js API proxy', () => {
  const originalApiUrl = process.env.NEXT_PUBLIC_API_URL;

  afterEach(() => {
    if (originalApiUrl === undefined) delete process.env.NEXT_PUBLIC_API_URL;
    else process.env.NEXT_PUBLIC_API_URL = originalApiUrl;
    jest.resetModules();
  });

  it('forwards API paths to the configured backend origin', async () => {
    process.env.NEXT_PUBLIC_API_URL = 'https://api.cooplumen.test/';
    // The config reads the URL when it loads, so load it after setting the variable.
    const config = jest.requireActual<NextConfig>('../../../next.config.js');

    await expect(config.rewrites?.()).resolves.toEqual([
      {
        source: '/api/:path*',
        destination: 'https://api.cooplumen.test/api/:path*',
      },
    ]);
  });
});
