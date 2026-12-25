/**
 * Builds the security headers applied to every page response by the Next.js
 * middleware.
 *
 * The Content-Security-Policy is nonce-based: every inline script must carry
 * the generated nonce (`script-src 'self' 'nonce-<value>'`), so an attacker
 * who can inject a script tag cannot get it executed without knowing the
 * per-request nonce. `unsafe-eval` is only permitted outside production.
 *
 * `connect-src` is limited to the API origin plus the Horizon and Soroban RPC
 * hosts read from environment variables, so the page can only talk to its own
 * backend and the Stellar network.
 *
 * Report-only mode (`CSP_REPORT_ONLY=1`) emits `Content-Security-Policy-Report-
 * Only` instead of `Content-Security-Policy`, so the policy can be rolled out
 * without breaking anything while violations are observed.
 */
export interface SecurityHeaderOptions {
  /** Per-request nonce bound to the CSP script/style directives. */
  nonce: string;
  /** Environment variables used to derive the allowed connect origins. */
  env: Record<string, string | undefined>;
  /** When true, emit `Content-Security-Policy-Report-Only` instead of enforcing. */
  reportOnly: boolean;
}

/** The CSP directive names the policy sets, in order. */
const DEFAULT_SRC = `'self'`;
const FRAME_ANCESTORS = `'none'`;
const BASE_URI = `'self'`;
const WORLD_ID_BRIDGE_ORIGIN = 'https://bridge.worldcoin.org';

function originOf(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    return new URL(url).origin;
  } catch {
    return undefined;
  }
}

function buildConnectSrc(env: Record<string, string | undefined>): string {
  const origins = [
    originOf(env.NEXT_PUBLIC_API_URL),
    originOf(env.STELLAR_HORIZON_URL),
    originOf(env.SOROBAN_RPC_URL),
    // The World ID widget polls its bridge for the proof; only allow it when
    // the feature is configured.
    env.NEXT_PUBLIC_WORLD_ID_APP_ID?.trim() ? WORLD_ID_BRIDGE_ORIGIN : undefined,
  ];
  const unique = [...new Set(origins.filter(Boolean))] as string[];
  return [`'self'`, ...unique].join(' ');
}

function buildScriptSrc(nonce: string, isProduction: boolean): string {
  const base = [`'self'`, `'nonce-${nonce}'`];
  return isProduction ? base.join(' ') : [...base, `'unsafe-eval'`].join(' ');
}

/** The CSP header the policy is sent under: enforced, or report-only. */
export function cspHeaderName(
  reportOnly: boolean
): 'Content-Security-Policy' | 'Content-Security-Policy-Report-Only' {
  return reportOnly ? 'Content-Security-Policy-Report-Only' : 'Content-Security-Policy';
}

export function buildSecurityHeaders(options: SecurityHeaderOptions): Record<string, string> {
  const { nonce, env, reportOnly } = options;
  const isProduction = env.NODE_ENV === 'production';

  const connectSrc = buildConnectSrc(env);
  const scriptSrc = buildScriptSrc(nonce, isProduction);

  const csp = [
    `default-src ${DEFAULT_SRC}`,
    `connect-src ${connectSrc}`,
    `script-src ${scriptSrc}`,
    `style-src 'self' 'nonce-${nonce}'`,
    // React `style={{...}}` props render as style attributes, which a nonce
    // cannot cover. Attributes cannot run script, so allow them separately
    // while <style> elements stay nonce-only.
    `style-src-attr 'unsafe-inline'`,
    `img-src 'self' data: https:`,
    `font-src 'self'`,
    `frame-ancestors ${FRAME_ANCESTORS}`,
    `base-uri ${BASE_URI}`,
    `object-src 'none'`,
    `form-action 'self'`,
  ].join('; ');

  const headers: Record<string, string> = {};
  headers[cspHeaderName(reportOnly)] = csp;
  headers['Referrer-Policy'] = 'no-referrer';
  headers['X-Content-Type-Options'] = 'nosniff';
  headers['Permissions-Policy'] =
    'camera=(), microphone=(), geolocation=(), payment=(), usb=(), bluetooth=()';
  if (isProduction) {
    headers['Strict-Transport-Security'] = 'max-age=63072000; includeSubDomains';
  }

  return headers;
}
