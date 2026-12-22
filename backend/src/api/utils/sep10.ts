import { Keypair, TransactionBuilder, WebAuth } from '@stellar/stellar-sdk';
import { StellarService } from '../../contracts/stellar';
import { logger } from '../../utils/logger';

const DEFAULT_HOME_DOMAIN = 'cooplumen.org';
const DEFAULT_TIMEOUT_SECONDS = 300;

let fallbackServerKeypair: Keypair | null = null;

function resolveServerKeypair(): Keypair {
  const configured = process.env.SEP10_SERVER_SECRET?.trim();
  if (configured) {
    return Keypair.fromSecret(configured);
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('SEP10_SERVER_SECRET must be configured in production');
  }
  if (!fallbackServerKeypair) {
    fallbackServerKeypair = Keypair.random();
    logger.warn(
      'SEP10_SERVER_SECRET is not set; using an ephemeral keypair for development/testing'
    );
  }
  return fallbackServerKeypair;
}

export interface Sep10Config {
  serverKeypair: Keypair;
  networkPassphrase: string;
  homeDomain: string;
  webAuthDomain: string;
  timeoutSeconds: number;
}

export function getSep10Config(): Sep10Config {
  const rawHomeDomain = process.env.SEP10_HOME_DOMAIN?.trim();
  const homeDomain =
    rawHomeDomain && rawHomeDomain.length > 0 ? rawHomeDomain : DEFAULT_HOME_DOMAIN;
  const rawWebAuthDomain = process.env.SEP10_WEB_AUTH_DOMAIN?.trim();
  const webAuthDomain =
    rawWebAuthDomain && rawWebAuthDomain.length > 0 ? rawWebAuthDomain : homeDomain;
  const rawTimeout = Number(process.env.SEP10_TIMEOUT_SECONDS ?? DEFAULT_TIMEOUT_SECONDS);
  const timeoutSeconds =
    Number.isFinite(rawTimeout) && rawTimeout > 0
      ? Math.floor(rawTimeout)
      : DEFAULT_TIMEOUT_SECONDS;

  return {
    serverKeypair: resolveServerKeypair(),
    networkPassphrase: StellarService.getNetwork(),
    homeDomain,
    webAuthDomain,
    timeoutSeconds,
  };
}

export class Sep10AuthError extends Error {
  readonly status: number;

  constructor(message: string, status = 401) {
    super(message);
    this.name = 'Sep10AuthError';
    this.status = status;
  }
}

interface PendingSep10Entry {
  account: string;
  expiresAt: number;
}

const pendingSep10Challenges = new Map<string, PendingSep10Entry>();

function pruneExpiredSep10Challenges(): void {
  const now = Date.now();
  for (const [hash, entry] of pendingSep10Challenges) {
    if (entry.expiresAt < now) {
      pendingSep10Challenges.delete(hash);
    }
  }
}

/** Number of outstanding challenges (for tests). */
export function pendingSep10ChallengeCount(): number {
  return pendingSep10Challenges.size;
}

export function resetPendingSep10Challenges(): void {
  pendingSep10Challenges.clear();
}

export interface BuiltSep10Challenge {
  transaction: string;
  network_passphrase: string;
  hash: string;
  expiresAt: number;
}

/** Builds a SEP-10 challenge transaction and records its hash for single-use verification. */
export function buildSep10Challenge(
  account: string,
  options?: { memo?: string; clientDomain?: string }
): BuiltSep10Challenge {
  pruneExpiredSep10Challenges();
  const { serverKeypair, networkPassphrase, homeDomain, webAuthDomain, timeoutSeconds } =
    getSep10Config();

  const transaction = WebAuth.buildChallengeTx(
    serverKeypair,
    account,
    homeDomain,
    timeoutSeconds,
    networkPassphrase,
    webAuthDomain,
    options?.memo,
    options?.clientDomain
  );

  const txObj = TransactionBuilder.fromXDR(transaction, networkPassphrase);
  const hash = txObj.hash().toString('hex');
  const expiresAt = Date.now() + timeoutSeconds * 1000;

  // One outstanding challenge per account, like the legacy flow, so anonymous
  // callers cannot grow this map without bound by requesting challenges.
  for (const [pendingHash, entry] of pendingSep10Challenges) {
    if (entry.account === account) pendingSep10Challenges.delete(pendingHash);
  }
  pendingSep10Challenges.set(hash, { account, expiresAt });

  return {
    transaction,
    network_passphrase: networkPassphrase,
    hash,
    expiresAt,
  };
}

/**
 * Verifies a client-signed SEP-10 challenge transaction according to the spec:
 * server signature, home domain, web_auth_domain, time bounds, single-use replay
 * protection, and client signer signature.
 */
export function verifySep10Challenge(signedXdr: string): { account: string } {
  pruneExpiredSep10Challenges();
  const { serverKeypair, networkPassphrase, homeDomain, webAuthDomain } = getSep10Config();
  const serverPublicKey = serverKeypair.publicKey();

  let readResult: ReturnType<typeof WebAuth.readChallengeTx>;
  try {
    readResult = WebAuth.readChallengeTx(
      signedXdr,
      serverPublicKey,
      networkPassphrase,
      homeDomain,
      webAuthDomain
    );
  } catch (err) {
    throw new Sep10AuthError(
      err instanceof Error ? err.message : 'Invalid SEP-10 challenge transaction'
    );
  }

  const hash = readResult.tx.hash().toString('hex');
  const pending = pendingSep10Challenges.get(hash);
  if (!pending || pending.expiresAt < Date.now()) {
    throw new Sep10AuthError(
      'Challenge transaction is unknown, expired, or has already been used.'
    );
  }

  // Consume immediately so a captured challenge cannot be replayed.
  pendingSep10Challenges.delete(hash);

  try {
    const signersFound = WebAuth.verifyChallengeTxSigners(
      signedXdr,
      serverPublicKey,
      networkPassphrase,
      [readResult.clientAccountID],
      homeDomain,
      webAuthDomain
    );
    if (!signersFound.includes(readResult.clientAccountID)) {
      throw new Sep10AuthError('Challenge transaction was not signed by the expected account.');
    }
  } catch (err) {
    if (err instanceof Sep10AuthError) throw err;
    throw new Sep10AuthError(
      err instanceof Error ? err.message : 'Challenge signature verification failed'
    );
  }

  return { account: readResult.clientAccountID };
}

/** Renders a minimal SEP-1 / SEP-10 `stellar.toml` document. */
export function buildStellarToml(origin?: string): string {
  const { serverKeypair, networkPassphrase, homeDomain } = getSep10Config();
  const base = (origin ?? process.env.API_PUBLIC_URL ?? `https://${homeDomain}`).replace(
    /\/+$/,
    ''
  );
  return [
    `NETWORK_PASSPHRASE="${networkPassphrase}"`,
    `SIGNING_KEY="${serverKeypair.publicKey()}"`,
    `WEB_AUTH_ENDPOINT="${base}/api/v1/auth/sep10"`,
    '',
  ].join('\n');
}
