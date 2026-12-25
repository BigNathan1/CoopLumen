import { NextResponse, type NextRequest } from 'next/server';
import { buildSecurityHeaders, cspHeaderName } from '@/lib/securityHeaders';

/** A fresh, unguessable nonce for each request (base64 of a random UUID). */
function createNonce(): string {
  return btoa(crypto.randomUUID());
}

/**
 * Applies a nonce-based Content-Security-Policy and the standard security
 * headers to every page response.
 *
 * The policy is also set on the forwarded request, together with an `x-nonce`
 * header: Next.js reads the nonce from the request's CSP header and stamps it
 * on its own inline scripts, and the root layout reads `x-nonce` for the
 * pre-paint theme and locale scripts. Without that, an enforced policy would
 * block Next's bootstrap scripts and the page would never hydrate.
 *
 * The CSP is emitted in report-only mode when `CSP_REPORT_ONLY=1`, so it can
 * be rolled out without breaking the site while violations are observed.
 */
export function proxy(request: NextRequest): NextResponse {
  const nonce = createNonce();
  const reportOnly = process.env.CSP_REPORT_ONLY === '1';
  const headers = buildSecurityHeaders({ nonce, env: process.env, reportOnly });
  const policyHeader = cspHeaderName(reportOnly);

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set(policyHeader, headers[policyHeader]);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  for (const [name, value] of Object.entries(headers)) {
    response.headers.set(name, value);
  }

  return response;
}

export const config = {
  matcher: [
    {
      // Pages only: skip static assets, image optimisation and the favicon,
      // and skip router prefetches, which render no HTML of their own.
      source: '/((?!_next/static|_next/image|favicon.ico|.*\\..*$).*)',
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
  ],
};
