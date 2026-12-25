import robots from '../robots';

describe('robots', () => {
  const saved = process.env.NEXT_PUBLIC_APP_URL;
  afterEach(() => {
    process.env.NEXT_PUBLIC_APP_URL = saved;
  });

  it('allows the public site and keeps private pages out', () => {
    const rules = robots().rules;
    const rule = Array.isArray(rules) ? rules[0] : rules;
    expect(rule).toMatchObject({ userAgent: '*', allow: '/' });
    expect(rule?.disallow).toEqual(expect.arrayContaining(['/profile', '/dashboard', '/api']));
  });

  it('points at an absolute sitemap URL', () => {
    process.env.NEXT_PUBLIC_APP_URL = 'https://coop.example/';
    expect(robots().sitemap).toBe('https://coop.example/sitemap.xml');
  });
});
