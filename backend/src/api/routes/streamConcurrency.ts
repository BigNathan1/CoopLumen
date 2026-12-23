import { logger } from '../../utils/logger';
import type { Horizon } from '@stellar/stellar-sdk';
import { StellarService } from '../../contracts/stellar';

type PaymentHandler = (message: Horizon.ServerApi.PaymentOperationRecord) => void;
type ErrorHandler = (error: Error) => void;

export interface StreamConcurrencyCapacity {
  /** Max concurrent streams from a single client IP. */
  perIp: number;
  /** Max concurrent streams for a single Stellar account. */
  perAccount: number;
  /** Max concurrent streams across all clients. */
  global: number;
  /** Retry-After delay advertised when a cap is hit, in milliseconds. */
  retryAfterMs: number;
}

const DEFAULT_CAPACITY: StreamConcurrencyCapacity = {
  perIp: 5,
  perAccount: 10,
  global: 100,
  retryAfterMs: 5000,
};

/**
 * A positive integer from the environment, or the default. An invalid value
 * must not become NaN: `count > NaN` is always false, which would silently
 * disable the cap.
 */
function positiveIntEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    logger.warn(`Ignoring invalid ${name}; using the default`, { value: raw, default: fallback });
    return fallback;
  }
  return value;
}

function readCapacity(): StreamConcurrencyCapacity {
  return {
    perIp: positiveIntEnv('STREAM_MAX_PER_IP', DEFAULT_CAPACITY.perIp),
    perAccount: positiveIntEnv('STREAM_MAX_PER_ACCOUNT', DEFAULT_CAPACITY.perAccount),
    global: positiveIntEnv('STREAM_MAX_GLOBAL', DEFAULT_CAPACITY.global),
    retryAfterMs: positiveIntEnv('STREAM_RETRY_AFTER_MS', DEFAULT_CAPACITY.retryAfterMs),
  };
}

interface StreamReservation {
  id: string;
  ip: string;
  account: string;
}

interface SharedHorizonStream {
  cancel: (() => void) | null;
  subscribers: Map<string, { onMessage: PaymentHandler; onError: ErrorHandler }>;
}

/**
 * Tracks concurrent payment-stream connections and caps them per client IP,
 * per Stellar account, and globally. Horizon streams for the same account
 * (and cursor) are shared across subscribers so one script cannot open one
 * Horizon connection per SSE client.
 */
export class StreamConcurrencyManager {
  private readonly reservations = new Map<string, StreamReservation>();
  private readonly ipCounts = new Map<string, number>();
  private readonly accountCounts = new Map<string, number>();
  private readonly sharedStreams = new Map<string, SharedHorizonStream>();
  private globalCount = 0;

  reserve(
    ip: string,
    account: string,
    cursor: string
  ): { ok: true; release: () => void } | { ok: false; retryAfterMs: number } {
    const { perIp, perAccount, global, retryAfterMs } = readCapacity();

    const ipCount = (this.ipCounts.get(ip) ?? 0) + 1;
    if (ipCount > perIp) {
      return { ok: false, retryAfterMs };
    }

    const accountCount = (this.accountCounts.get(account) ?? 0) + 1;
    if (accountCount > perAccount) {
      return { ok: false, retryAfterMs };
    }

    if (this.globalCount + 1 > global) {
      logger.warn('Global payment-stream concurrency cap reached', {
        global: this.globalCount,
        cap: global,
        ip,
        account,
      });
      return { ok: false, retryAfterMs };
    }

    const id = `${ip}\0${account}\0${cursor}\0${Date.now()}\0${Math.random().toString(36).slice(2)}`;
    this.reservations.set(id, { id, ip, account });
    this.ipCounts.set(ip, ipCount);
    this.accountCounts.set(account, accountCount);
    this.globalCount += 1;

    return {
      ok: true,
      release: (): void => {
        const reservation = this.reservations.get(id);
        if (!reservation) return;
        this.reservations.delete(id);

        const nextIp = (this.ipCounts.get(ip) ?? 1) - 1;
        if (nextIp <= 0) this.ipCounts.delete(ip);
        else this.ipCounts.set(ip, nextIp);

        const nextAccount = (this.accountCounts.get(account) ?? 1) - 1;
        if (nextAccount <= 0) this.accountCounts.delete(account);
        else this.accountCounts.set(account, nextAccount);

        this.globalCount = Math.max(0, this.globalCount - 1);
      },
    };
  }

  /**
   * Returns a cancel function for a Horizon payment stream shared across all
   * subscribers of the same account+cursor. The first subscriber opens the
   * Horizon stream; the last to leave cancels it, so no Horizon stream
   * outlives its subscribers.
   */
  obtainStream(
    account: string,
    cursor: string,
    onMessage: PaymentHandler,
    onError: ErrorHandler
  ): () => void {
    const key = `${account}\0${cursor}`;
    let shared = this.sharedStreams.get(key);
    if (!shared) {
      shared = { cancel: null, subscribers: new Map() };
      this.sharedStreams.set(key, shared);
    }

    const subId = Math.random().toString(36).slice(2);
    shared.subscribers.set(subId, { onMessage, onError });

    if (shared.subscribers.size === 1 && !shared.cancel) {
      shared.cancel = StellarService.streamPayments(
        account,
        (payment) => {
          for (const subscriber of shared.subscribers.values()) {
            subscriber.onMessage(payment);
          }
        },
        (error) => {
          for (const subscriber of shared.subscribers.values()) {
            subscriber.onError(error);
          }
        },
        cursor
      );
    }

    return () => {
      shared.subscribers.delete(subId);
      if (shared.subscribers.size === 0) {
        shared.cancel?.();
        shared.cancel = null;
        this.sharedStreams.delete(key);
      }
    };
  }

  /** Visible for testing: number of currently reserved streams. */
  get activeStreamCount(): number {
    return this.globalCount;
  }

  /** Visible for testing: number of shared Horizon streams currently open. */
  get openSharedStreamCount(): number {
    return this.sharedStreams.size;
  }

  /** Clears all reservations and shared streams. Intended for tests. */
  reset(): void {
    this.reservations.clear();
    this.ipCounts.clear();
    this.accountCounts.clear();
    this.sharedStreams.clear();
    this.globalCount = 0;
  }
}

export const streamConcurrencyManager = new StreamConcurrencyManager();
