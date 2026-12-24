# Content Security Policy

The frontend serves pages behind a strict, nonce-based Content Security Policy
(CSP) implemented in the Next.js proxy (`frontend/src/proxy.ts`, the Next.js 16
name for middleware). The
policy is the primary defence against injected scripts that could ask a member's
wallet to sign something malicious.

## Policy

- `default-src 'self'`
- `connect-src 'self'` plus the API origin and the Horizon / Soroban RPC hosts
  derived from `NEXT_PUBLIC_API_URL`, `STELLAR_HORIZON_URL` and `SOROBAN_RPC_URL`.
- `script-src 'self' 'nonce-<value>'` — every inline script must carry the
  per-request nonce; injected scripts without it are blocked.
- `style-src 'self' 'nonce-<value>'`, with `style-src-attr 'unsafe-inline'` so
  React `style` props (style attributes, which cannot run script) still work.
- `object-src 'none'` and `form-action 'self'`.
- `frame-ancestors 'none'` — the app cannot be framed.
- `base-uri 'self'`
- `unsafe-eval` is permitted outside production only; production builds never
  allow it.

## Companion headers

| Header                      | Value                                                                 |
| --------------------------- | --------------------------------------------------------------------- |
| `Referrer-Policy`           | `no-referrer`                                                         |
| `X-Content-Type-Options`    | `nosniff`                                                             |
| `Permissions-Policy`        | camera, microphone, geolocation, payment, usb, bluetooth all disabled |
| `Strict-Transport-Security` | `max-age=63072000; includeSubDomains` (production only)               |

## Report-only rollout

The policy ships in **report-only mode** by default: the proxy emits
`Content-Security-Policy-Report-Only` instead of `Content-Security-Policy`, so
violations are reported (to a configured endpoint or the console) without
blocking anything. Set `CSP_REPORT_ONLY=1` to keep report-only behaviour; unset
it to enforce the policy.

Before switching to enforced mode:

1. Confirm no inline scripts in `src/app` or components lack a nonce — every
   `<script>` must carry the per-request nonce, or it will be blocked.
2. Verify the report-only endpoint receives no unexpected violations.
3. Unset `CSP_REPORT_ONLY` and redeploy.

## Environment variables

| Variable              | Purpose                                   | Default                               |
| --------------------- | ----------------------------------------- | ------------------------------------- |
| `STELLAR_HORIZON_URL` | Horizon host allowed in `connect-src`     | `https://horizon-testnet.stellar.org` |
| `SOROBAN_RPC_URL`     | Soroban RPC host allowed in `connect-src` | `https://soroban-testnet.stellar.org` |
| `CSP_REPORT_ONLY`     | Set to `1` to run report-only             | `1`                                   |

## Tests

`frontend/src/lib/__tests__/securityHeaders.test.ts` asserts the CSP and
companion headers are emitted correctly, including report-only mode, the
production-only `unsafe-eval` restriction, and HSTS.

## How the nonce reaches the page

The proxy generates a nonce per request and sets the policy on both the
response and the forwarded request, plus an `x-nonce` request header. Next.js
reads the nonce from the request's CSP header and adds it to its own inline
bootstrap scripts. The root layout (`frontend/src/app/layout.tsx`) reads
`x-nonce` and puts it on the pre-paint theme and locale scripts. Reading the
request headers makes every page render dynamically. This is required, because
a prerendered page cannot carry a per-request nonce.
