import { Router, Request, Response } from 'express';
import { randomBytes } from 'crypto';
import { Keypair } from '@stellar/stellar-sdk';
import { validateBody, validateParams, validateQuery } from '../middleware/validate';
import {
  authChallengeParamsSchema,
  authChallengeSchema,
  authVerifySchema,
  sep10ChallengeQuerySchema,
  sep10VerifySchema,
} from '../schemas/auth';
import { Sep10AuthError, buildSep10Challenge, verifySep10Challenge } from '../utils/sep10';
import { createSessionToken } from '../utils/sessionToken';
import { clearAuthCookie, setAuthCookie } from '../utils/authCookie';
import { clearCsrfCookie, generateCsrfToken, setCsrfCookie } from '../utils/csrf';
import {
  issueRefreshToken,
  consumeRefreshToken,
  setRefreshCookie,
  clearRefreshCookie,
  readRefreshCookie,
} from '../utils/refreshToken';

export const authRouter: Router = Router();

const CHALLENGE_TTL_MS = 5 * 60 * 1000;

interface PendingChallenge {
  challenge: string;
  expiresAt: number;
}

/**
 * Outstanding sign-in challenges, keyed by address. In-memory is sufficient
 * because a challenge is single-use and short-lived (5 minutes) — losing them
 * on a restart just means the client re-requests one, and a multi-instance
 * deployment would need this in Redis alongside the balance cache.
 */
const pendingChallenges = new Map<string, PendingChallenge>();

function pruneExpiredChallenges(): void {
  const now = Date.now();
  for (const [address, entry] of pendingChallenges) {
    if (entry.expiresAt < now) {
      pendingChallenges.delete(address);
    }
  }
}

function issueChallenge(address: string): string {
  pruneExpiredChallenges();

  const nonce = randomBytes(24).toString('hex');
  const challenge = `CoopLumen authentication request\naddress: ${address}\nnonce: ${nonce}`;

  pendingChallenges.set(address, { challenge, expiresAt: Date.now() + CHALLENGE_TTL_MS });
  return challenge;
}

const LEGACY_CHALLENGE_SUNSET = 'Wed, 01 Jul 2027 00:00:00 GMT';

function setLegacyDeprecationHeaders(res: Response): void {
  res.setHeader('Deprecation', 'true');
  res.setHeader('Sunset', LEGACY_CHALLENGE_SUNSET);
  res.setHeader('Link', '</api/v1/auth/sep10>; rel="successor-version"');
}

/**
 * @route GET /api/v1/auth/challenge/:publicKey
 * @access Public
 * @deprecated Use GET /api/v1/auth/sep10?account=<publicKey> instead.
 */
authRouter.get(
  '/challenge/:publicKey',
  validateParams(authChallengeParamsSchema),
  (req: Request, res: Response): void => {
    setLegacyDeprecationHeaders(res);
    const { publicKey } = req.params as { publicKey: string };
    res.json({ data: { challenge: issueChallenge(publicKey) } });
  }
);

/**
 * @route POST /api/v1/auth/challenge
 * @access Public
 * @deprecated Use GET /api/v1/auth/sep10?account=<address> instead.
 */
authRouter.post(
  '/challenge',
  validateBody(authChallengeSchema),
  (req: Request, res: Response): void => {
    setLegacyDeprecationHeaders(res);
    const { address } = req.body as { address: string };
    res.json({ data: { challenge: issueChallenge(address) } });
  }
);

/**
 * @route GET /api/v1/auth/sep10
 * @access Public
 * @description Issues a SEP-10 challenge transaction XDR for the given account.
 */
authRouter.get(
  '/sep10',
  validateQuery(sep10ChallengeQuerySchema),
  (req: Request, res: Response): void => {
    const { account, memo, client_domain } = req.query as unknown as {
      account: string;
      memo?: string;
      client_domain?: string;
    };
    const challenge = buildSep10Challenge(account, {
      memo,
      clientDomain: client_domain,
    });
    res.json({
      transaction: challenge.transaction,
      network_passphrase: challenge.network_passphrase,
      data: {
        transaction: challenge.transaction,
        network_passphrase: challenge.network_passphrase,
      },
    });
  }
);

/**
 * @route POST /api/v1/auth/sep10
 * @access Public
 * @description Verifies a signed SEP-10 challenge transaction and issues session cookies + token.
 */
authRouter.post('/sep10', validateBody(sep10VerifySchema), (req: Request, res: Response): void => {
  const clientIp = getClientIp(req);
  if (isIpBlockedFromAuth(clientIp)) {
    res.status(429).json({
      data: null,
      error: 'Too many failed authentication attempts. Please try again later.',
    });
    return;
  }

  const { transaction } = req.body as { transaction: string };
  let account: string;
  try {
    ({ account } = verifySep10Challenge(transaction));
  } catch (err) {
    recordFailedAuthAttempt(clientIp);
    const status = err instanceof Sep10AuthError ? err.status : 401;
    const message = err instanceof Error ? err.message : 'SEP-10 verification failed';
    res.status(status).json({ data: null, error: message });
    return;
  }

  clearFailedAuthAttempts(clientIp);

  const { token, expiresAt } = createSessionToken(account);
  setAuthCookie(res, token, expiresAt);
  const refresh = issueRefreshToken(account);
  setRefreshCookie(res, refresh.token, refresh.expiresAt);
  const csrfToken = generateCsrfToken();
  setCsrfCookie(res, csrfToken);
  res.json({
    token,
    data: { token, address: account, expiresAt, csrfToken },
  });
});

export const MAX_FAILED_AUTH_ATTEMPTS = 10;
export const FAILED_AUTH_WINDOW_MS = 5 * 60 * 1000; // 5 minutes

/**
 * Tracks failed authentication timestamps per client IP.
 */
const failedAuthAttemptsByIp = new Map<string, number[]>();

function getClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string') {
    return forwarded.split(',')[0].trim();
  }
  return req.ip ?? req.socket?.remoteAddress ?? 'unknown';
}

function pruneFailedAttempts(ip: string): number[] {
  const now = Date.now();
  const attempts = failedAuthAttemptsByIp.get(ip) ?? [];
  const valid = attempts.filter((timestamp) => now - timestamp < FAILED_AUTH_WINDOW_MS);
  if (valid.length === 0) {
    failedAuthAttemptsByIp.delete(ip);
  } else {
    failedAuthAttemptsByIp.set(ip, valid);
  }
  return valid;
}

export function isIpBlockedFromAuth(ip: string): boolean {
  const recent = pruneFailedAttempts(ip);
  return recent.length >= MAX_FAILED_AUTH_ATTEMPTS;
}

export function recordFailedAuthAttempt(ip: string): void {
  const now = Date.now();
  const recent = pruneFailedAttempts(ip);
  recent.push(now);
  failedAuthAttemptsByIp.set(ip, recent);
}

export function clearFailedAuthAttempts(ip: string): void {
  failedAuthAttemptsByIp.delete(ip);
}

export function resetFailedAuthAttempts(): void {
  failedAuthAttemptsByIp.clear();
}

/**
 * @route POST /api/v1/auth/verify
 * @access Public
 * @description Second step of wallet sign-in: verifies the Ed25519 signature
 * over a challenge previously issued for `address` and, on success, mints a
 * short-lived HMAC-signed session token to authenticate later requests as
 * that address. The token is set in an httpOnly, SameSite=Strict cookie (Secure
 * in production) so browser scripts cannot read it, and is also returned in the
 * body for non-browser clients that send it as a Bearer token.
 * Tracks failed attempts per IP and blocks subsequent requests for 5 minutes
 * after 10 failures.
 * @param {string} body.address - Stellar StrKey that signed the challenge.
 * @param {string} body.challenge - The exact challenge string returned by /challenge.
 * @param {string} body.signature - Base64-encoded Ed25519 signature over the challenge.
 * @returns {200} `{ data: { token, address, expiresAt } }` plus a `Set-Cookie` session cookie.
 * @returns {401} Challenge missing/expired/mismatched, or signature verification failed.
 * @returns {429} Blocked after 10 failed authentication attempts within 5 minutes.
 */
authRouter.post('/verify', validateBody(authVerifySchema), (req: Request, res: Response): void => {
  const clientIp = getClientIp(req);
  if (isIpBlockedFromAuth(clientIp)) {
    res.status(429).json({
      data: null,
      error: 'Too many failed authentication attempts. Please try again later.',
    });
    return;
  }

  pruneExpiredChallenges();

  const { address, challenge, signature } = req.body as {
    address: string;
    challenge: string;
    signature: string;
  };

  const pending = pendingChallenges.get(address);
  if (pending?.challenge !== challenge) {
    recordFailedAuthAttempt(clientIp);
    res.status(401).json({
      data: null,
      error: 'No matching challenge for this address. Request a new one.',
    });
    return;
  }

  // Single-use: consumed whether or not the signature checks out, so a
  // captured signature cannot be replayed against the same challenge.
  pendingChallenges.delete(address);

  let verified = false;
  try {
    verified = Keypair.fromPublicKey(address).verify(
      Buffer.from(challenge, 'utf8'),
      Buffer.from(signature, 'base64')
    );
  } catch {
    verified = false;
  }

  if (!verified) {
    recordFailedAuthAttempt(clientIp);
    res.status(401).json({ data: null, error: 'Signature verification failed' });
    return;
  }

  clearFailedAuthAttempts(clientIp);

  const { token, expiresAt } = createSessionToken(address);
  setAuthCookie(res, token, expiresAt);
  const refresh = issueRefreshToken(address);
  setRefreshCookie(res, refresh.token, refresh.expiresAt);
  const csrfToken = generateCsrfToken();
  setCsrfCookie(res, csrfToken);
  res.json({ data: { token, address, expiresAt, csrfToken } });
});

/**
 * @route POST /api/v1/auth/refresh
 * @access Public (requires the httpOnly refresh cookie set by /verify or a previous refresh)
 * @description Exchanges a refresh token for a new session token without a new
 * wallet signature. Refresh tokens rotate: the presented one is invalidated and
 * a replacement is set, so a stolen token that was already used is useless.
 * The new session token is set in the session cookie and returned in the body.
 * @returns {200} `{ data: { token, address, expiresAt, csrfToken } }` plus `Set-Cookie` for the session and refresh cookies.
 * @returns {401} Refresh token missing, unknown, already used, or expired.
 */
authRouter.post('/refresh', (req: Request, res: Response): void => {
  const presented = readRefreshCookie(req);
  const address = presented ? consumeRefreshToken(presented) : null;

  if (!address) {
    clearRefreshCookie(res);
    res.status(401).json({ data: null, error: 'Invalid or expired refresh token' });
    return;
  }

  const { token, expiresAt } = createSessionToken(address);
  const next = issueRefreshToken(address);
  setAuthCookie(res, token, expiresAt);
  setRefreshCookie(res, next.token, next.expiresAt);
  const csrfToken = generateCsrfToken();
  setCsrfCookie(res, csrfToken);
  res.json({ data: { token, address, expiresAt, csrfToken } });
});

/**
 * @route POST /api/v1/auth/logout
 * @access Public
 * @description Ends the browser session by expiring the httpOnly session
 * cookie. Idempotent: it succeeds whether or not a cookie was sent, so a client
 * with an already-expired session can still log out cleanly. Session tokens are
 * stateless HMAC tokens, so a copy of the token held elsewhere stays valid until
 * its own expiry (1 hour); this endpoint only removes it from the browser.
 * @returns {200} `{ data: { loggedOut: true } }` plus a `Set-Cookie` that expires the cookie.
 */
authRouter.post('/logout', (_req: Request, res: Response): void => {
  clearAuthCookie(res);
  clearRefreshCookie(res);
  clearCsrfCookie(res);
  res.json({ data: { loggedOut: true } });
});

/**
 * @route GET /api/v1/auth/csrf
 * @access Public
 * @description Issues a fresh CSRF token for the double-submit cookie pattern.
 * Sets the `cooplumen_csrf` cookie and returns the token in the response payload.
 * @returns {200} `{ data: { csrfToken } }`
 */
authRouter.get('/csrf', (_req: Request, res: Response): void => {
  const csrfToken = generateCsrfToken();
  setCsrfCookie(res, csrfToken);
  res.json({ data: { csrfToken } });
});
