import { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import { db } from '../../db';
import { logger } from '../../utils/logger';

/**
 * Idempotency-Key support for money-moving endpoints (#1086).
 *
 * On flaky mobile connections a client retries "Fund", "Repay" or "Transfer"
 * after a timeout, and without this middleware the second request records a
 * second funding or repayment. When an `Idempotency-Key` header is present:
 *
 *  - the first request claims `(caller, key)` with `state = 'in_flight'` and
 *    runs normally;
 *  - a repeat with the **same body** replays the stored response — same status
 *    code, same body, no side effect;
 *  - the same key with a **different body** is a client bug → `422`;
 *  - a repeat while the original is **still running** → `409`;
 *  - a key is scoped to the authenticated address (`req.auth.address`), so one
 *    member can never replay another member's response — the primary key in
 *    migration 042 is `(caller, key)`;
 *  - only 2xx responses are stored. A 4xx/5xx releases the key so a corrected
 *    retry can run;
 *  - a request that ends without a JSON response (an error past the error
 *    handler, `res.send`/`res.end`, or a dropped connection) releases the key
 *    when the response closes, and an `in_flight` row older than
 *    `IN_FLIGHT_TTL_SECONDS` (a crashed process) can be claimed again, so a
 *    key is never stuck answering 409.
 *
 * Requests without the header are untouched, so existing clients keep working.
 * Retention of old keys is deliberately out of scope (separate issue).
 */

/** Maximum accepted `Idempotency-Key` length (matches the column semantics). */
const KEY_MAX_LENGTH = 255;

/** Age after which an `in_flight` claim is treated as abandoned and reclaimable. */
export const IN_FLIGHT_TTL_SECONDS = 300;

/** Resolves the address a key is scoped to. Returning null answers 401. */
export type IdempotencyCaller = (req: Request) => string | null | undefined;

export interface IdempotencyOptions {
  /**
   * Caller resolver for routes that are not authenticated with
   * `requireAuth` (e.g. `/tokens/transfer`, which authenticates the signed
   * XDR instead). Defaults to `req.auth.address`.
   */
  caller?: IdempotencyCaller;
}

interface StoredIdempotencyRow {
  endpoint: string;
  request_hash: string;
  state: 'in_flight' | 'completed';
  response_body: unknown;
  status_code: number | null;
}

function readKey(req: Request): string | null {
  const header = req.headers['idempotency-key'];
  const raw = Array.isArray(header) ? header[0] : header;
  if (raw === undefined) return null;
  const key = raw.trim();
  return key.length > 0 ? key : null;
}

/**
 * Hash of the exact bytes the client sent. `app.ts` captures the raw JSON body
 * during parsing so the hash is stable across retries; the re-serialised
 * `req.body` is the fallback for parsers that do not capture raw bytes.
 */
function hashBody(req: Request): string {
  const raw = (req as Request & { rawBody?: Buffer }).rawBody;
  const bytes = raw ?? (req.body === undefined ? '' : JSON.stringify(req.body));
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

/** Route identity the key is bound to: same key on another route → 422. */
function endpointOf(req: Request): string {
  const pathOnly = req.originalUrl.split('?')[0];
  return `${req.method} ${pathOnly}`;
}

/**
 * Claims the key for this request. Returns the stored row when the key already
 * exists, or null when this request now owns it (or when the row vanished
 * between the insert and the select — a rare release race that degrades to
 * plain processing rather than failing the request).
 */
async function claimKey(
  caller: string,
  key: string,
  endpoint: string,
  requestHash: string
): Promise<StoredIdempotencyRow | null> {
  const inserted = await db.query<{ key: string }>(
    `INSERT INTO idempotency_keys (caller, key, endpoint, request_hash, state)
     VALUES ($1, $2, $3, $4, 'in_flight')
     ON CONFLICT (caller, key) DO UPDATE SET
       endpoint = EXCLUDED.endpoint,
       request_hash = EXCLUDED.request_hash,
       created_at = NOW()
     WHERE idempotency_keys.state = 'in_flight'
       AND idempotency_keys.created_at < NOW() - make_interval(secs => $5)
     RETURNING key`,
    [caller, key, endpoint, requestHash, IN_FLIGHT_TTL_SECONDS]
  );
  if (inserted.length > 0) return null;

  const [existing] = await db.query<StoredIdempotencyRow>(
    `SELECT endpoint, request_hash, state, response_body, status_code
     FROM idempotency_keys
     WHERE caller = $1 AND key = $2`,
    [caller, key]
  );
  return existing ?? null;
}

/** Deletes this request's in-flight claim so the key can be used again. */
function releaseKey(caller: string, key: string): Promise<unknown> {
  return db.query(
    `DELETE FROM idempotency_keys
     WHERE caller = $1 AND key = $2 AND state = 'in_flight'`,
    [caller, key]
  );
}

/** Stores a successful response, or releases the key after a failure. */
function persistOutcome(
  caller: string,
  key: string,
  endpoint: string,
  requestHash: string,
  status: number,
  body: unknown
): Promise<unknown> {
  if (status >= 200 && status < 300) {
    return db.query(
      `INSERT INTO idempotency_keys
         (caller, key, endpoint, request_hash, state, response_body, status_code)
       VALUES ($1, $2, $3, $4, 'completed', $5, $6)
       ON CONFLICT (caller, key) DO UPDATE SET
         state = 'completed',
         response_body = EXCLUDED.response_body,
         status_code = EXCLUDED.status_code`,
      [caller, key, endpoint, requestHash, JSON.stringify(body), status]
    );
  }
  // Non-success: let a corrected retry use the key instead of replaying the
  // failure forever.
  return releaseKey(caller, key);
}

/**
 * Express middleware factory. Apply **after** `requireAuth`, the rate limiter
 * and body validation so only well-formed, authenticated requests claim a key:
 *
 * ```ts
 * loanRouter.post('/:id/repay', requireAuth, writeLimiter, validateBody(...),
 *   idempotency(), handler);
 * ```
 */
export function idempotency(
  options: IdempotencyOptions = {}
): (req: Request, res: Response, next: NextFunction) => Promise<void> {
  const resolveCaller = options.caller ?? ((req: Request): string | undefined => req.auth?.address);

  return async function idempotencyMiddleware(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    const key = readKey(req);
    if (!key) {
      next();
      return;
    }
    if (key.length > KEY_MAX_LENGTH || /[\r\n]/.test(key)) {
      res.status(400).json({
        data: null,
        error: `Idempotency-Key must be 1-${KEY_MAX_LENGTH} characters with no line breaks`,
        code: 'VALIDATION_ERROR',
      });
      return;
    }

    const caller = resolveCaller(req);
    if (!caller) {
      // No identity to scope the key to. Authenticated routes always have
      // `req.auth` here (requireAuth runs first); routes that derive the
      // caller from the payload (e.g. the signed XDR on /tokens/transfer) are
      // simply not protected when the payload cannot be read — the handler
      // still rejects it, so no side effect is at risk.
      next();
      return;
    }

    const endpoint = endpointOf(req);
    const requestHash = hashBody(req);

    let existing: StoredIdempotencyRow | null;
    try {
      existing = await claimKey(caller, key, endpoint, requestHash);
    } catch (error) {
      // Never let an idempotency bookkeeping failure block the request itself.
      logger.error('Idempotency key claim failed', { error, caller, endpoint });
      next();
      return;
    }

    if (existing) {
      if (existing.endpoint !== endpoint || existing.request_hash !== requestHash) {
        res.status(422).json({
          data: null,
          error: 'This Idempotency-Key was already used with a different request body',
          code: 'IDEMPOTENCY_KEY_REUSE',
        });
        return;
      }
      if (existing.state === 'in_flight') {
        res.status(409).json({
          data: null,
          error: 'A request with this Idempotency-Key is already in flight',
          code: 'IDEMPOTENT_REQUEST_IN_PROGRESS',
        });
        return;
      }
      res.status(existing.status_code ?? 200).json(existing.response_body);
      return;
    }

    // This request owns the key: capture its outcome before the response is
    // written, so a retry that arrives after the client sees success always
    // finds the stored response to replay.
    let outcomeRecorded = false;
    res.on('close', () => {
      if (outcomeRecorded) return;
      void Promise.resolve(releaseKey(caller, key)).catch((error: unknown) => {
        logger.error('Failed to release idempotency key', { error, caller, endpoint });
      });
    });

    const originalJson = res.json.bind(res);
    res.json = ((body: unknown) => {
      outcomeRecorded = true;
      const outcome = persistOutcome(caller, key, endpoint, requestHash, res.statusCode, body);
      void Promise.resolve(outcome)
        .catch((error: unknown) => {
          logger.error('Failed to store idempotent response', { error, caller, endpoint });
        })
        .finally(() => originalJson(body));
      return res;
    }) as typeof res.json;

    next();
  };
}
