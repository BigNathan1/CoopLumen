import { buildSecurityHeaders } from '../securityHeaders';

const baseEnv = {
  NODE_ENV: 'production',
  NEXT_PUBLIC_API_URL: 'https://api.example.com',
  STELLAR_HORIZON_URL: 'https://horizon-testnet.stellar.org',
  SOROBAN_RPC_URL: 'https://soroban-testnet.stellar.org',
};

describe('buildSecurityHeaders', () => {
  it('sets an enforced CSP in production with a nonce and no unsafe-eval', () => {
    const headers = buildSecurityHeaders({
      nonce: 'abc123',
      env: baseEnv,
      reportOnly: false,
    });

    expect(headers['Content-Security-Policy']).toBeDefined();
    expect(headers['Content-Security-Policy-Report-Only']).toBeUndefined();
    const csp = headers['Content-Security-Policy'];
    expect(csp).toContain(`default-src 'self'`);
    expect(csp).toContain(`script-src 'self' 'nonce-abc123'`);
    expect(csp).not.toContain('unsafe-eval');
    expect(csp).toContain(`frame-ancestors 'none'`);
    expect(csp).toContain(`style-src-attr 'unsafe-inline'`);
    expect(csp).toContain(`object-src 'none'`);
    expect(csp).toContain(
      `connect-src 'self' https://api.example.com https://horizon-testnet.stellar.org https://soroban-testnet.stellar.org`
    );
  });

  it('emits report-only header instead when CSP_REPORT_ONLY is set', () => {
    const headers = buildSecurityHeaders({
      nonce: 'nonce',
      env: { ...baseEnv, NODE_ENV: 'production' },
      reportOnly: true,
    });

    expect(headers['Content-Security-Policy-Report-Only']).toBeDefined();
    expect(headers['Content-Security-Policy']).toBeUndefined();
  });

  it('allows unsafe-eval outside production', () => {
    const headers = buildSecurityHeaders({
      nonce: 'nonce',
      env: { ...baseEnv, NODE_ENV: 'development' },
      reportOnly: false,
    });

    expect(headers['Content-Security-Policy']).toContain("'unsafe-eval'");
  });

  it('sets the standard security headers', () => {
    const headers = buildSecurityHeaders({
      nonce: 'nonce',
      env: baseEnv,
      reportOnly: false,
    });

    expect(headers['Referrer-Policy']).toBe('no-referrer');
    expect(headers['X-Content-Type-Options']).toBe('nosniff');
    expect(headers['Permissions-Policy']).toContain('camera=()');
    expect(headers['Strict-Transport-Security']).toBe('max-age=63072000; includeSubDomains');
  });

  it('omits HSTS outside production', () => {
    const headers = buildSecurityHeaders({
      nonce: 'nonce',
      env: { ...baseEnv, NODE_ENV: 'development' },
      reportOnly: false,
    });

    expect(headers['Strict-Transport-Security']).toBeUndefined();
  });

  it('derives connect-src from configured origins only', () => {
    const headers = buildSecurityHeaders({
      nonce: 'nonce',
      env: { ...baseEnv, SOROBAN_RPC_URL: undefined },
      reportOnly: false,
    });

    const csp = headers['Content-Security-Policy'];
    expect(csp).toContain(
      `connect-src 'self' https://api.example.com https://horizon-testnet.stellar.org`
    );
    expect(csp).not.toContain('soroban');
  });

  it('allows the World ID bridge only when World ID is configured', () => {
    const off = buildSecurityHeaders({ nonce: 'nonce', env: baseEnv, reportOnly: false });
    expect(off['Content-Security-Policy']).not.toContain('bridge.worldcoin.org');

    const on = buildSecurityHeaders({
      nonce: 'nonce',
      env: { ...baseEnv, NEXT_PUBLIC_WORLD_ID_APP_ID: 'app_staging_123' },
      reportOnly: false,
    });
    expect(on['Content-Security-Policy']).toContain(
      `connect-src 'self' https://api.example.com https://horizon-testnet.stellar.org https://soroban-testnet.stellar.org https://bridge.worldcoin.org`
    );
  });
});
