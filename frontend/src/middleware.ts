import { NextResponse, type NextRequest } from 'next/server';
import { buildSecurityHeaders } from '@/lib/securityHeaders';

/** Paths the middleware must never touch: static assets and Next internals. */
const IGNORE_PATTERN = /^\/_next\/|^\/_next\/.*|\/favicon\.ico|\..+$/;

/**
 * Applies a nonce-based Content-Security-Policy and the standard security
 * headers to every page response.
 *
 * The CSP is emitted in report-only mode when `CSP_REPORT_ONLY=1`, so it can
 * be rolled out without breaking the site while violations are observed.
 */
export function middleware(request: NextRequest): NextResponse {
  if (IGNORE_PATTERN.test(request.nextUrl.pathname)) {
    return NextResponse.next();
  }

  const response = NextResponse.next();
  const headers = buildSecurityHeaders({
    nonce: crypto.randomUUID(),
    env: process.env,
    reportOnly: process.env.CSP_REPORT_ONLY === '1',
  });

  for (const [name, value] of Object.entries(headers)) {
    response.headers.set(name, value);
  }

  return response;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\\..*$).*)'],
};
