/**
 * @jest-environment node
 */
import { NextRequest } from 'next/server';
import { proxy } from '../proxy';

const ORIGINAL_ENV = process.env;

function nonceFrom(policy: string): string {
  const match = /'nonce-([^']+)'/.exec(policy);
  if (!match) throw new Error(`no nonce in policy: ${policy}`);
  return match[1];
}

beforeEach(() => {
  process.env = { ...ORIGINAL_ENV, NEXT_PUBLIC_API_URL: 'https://api.example.com' };
  delete process.env.CSP_REPORT_ONLY;
});

afterAll(() => {
  process.env = ORIGINAL_ENV;
});

describe('proxy', () => {
  it('sets the enforced CSP and security headers on a page response', () => {
    const response = proxy(new NextRequest('https://app.example.com/communities'));

    const policy = response.headers.get('content-security-policy');
    expect(policy).toContain(`default-src 'self'`);
    expect(policy).toContain(`frame-ancestors 'none'`);
    expect(policy).toContain('https://api.example.com');
    expect(response.headers.get('content-security-policy-report-only')).toBeNull();
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    expect(response.headers.get('permissions-policy')).toContain('camera=()');
  });

  it('forwards the same nonce to Next.js on the request', () => {
    const response = proxy(new NextRequest('https://app.example.com/'));
    const nonce = nonceFrom(response.headers.get('content-security-policy') ?? '');

    // NextResponse.next({ request: { headers } }) exposes overridden request
    // headers as x-middleware-request-* on the response.
    expect(response.headers.get('x-middleware-request-x-nonce')).toBe(nonce);
    expect(response.headers.get('x-middleware-request-content-security-policy')).toContain(
      `'nonce-${nonce}'`
    );
  });

  it('uses a different nonce for each request', () => {
    const first = proxy(new NextRequest('https://app.example.com/'));
    const second = proxy(new NextRequest('https://app.example.com/'));

    expect(nonceFrom(first.headers.get('content-security-policy') ?? '')).not.toBe(
      nonceFrom(second.headers.get('content-security-policy') ?? '')
    );
  });

  it('sends the policy report-only when CSP_REPORT_ONLY=1', () => {
    process.env.CSP_REPORT_ONLY = '1';
    const response = proxy(new NextRequest('https://app.example.com/'));

    expect(response.headers.get('content-security-policy')).toBeNull();
    expect(response.headers.get('content-security-policy-report-only')).toContain(
      `default-src 'self'`
    );
    expect(response.headers.get('x-middleware-request-content-security-policy-report-only')).toBe(
      response.headers.get('content-security-policy-report-only')
    );
  });
});
