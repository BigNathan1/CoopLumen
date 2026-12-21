import { PoolClient } from 'pg';
import { db } from '../db';

/**
 * Retention periods (days) for tables that only grow. Read from the
 * environment so operators can tune them per deployment; the defaults are
 * documented in docs/compliance.md.
 */
export interface RetentionConfig {
  /** Days an idempotency key is kept for replay before it is deleted. */
  idempotencyKeyDays: number;
  /** Days a *read* notification is kept before it is deleted. Unread
   * notifications are never deleted by this job. */
  readNotificationDays: number;
  /** Rows deleted per statement, so no single DELETE locks a table long. */
  batchSize: number;
}

export interface RetentionResult {
  /** False when another instance held the advisory lock and this run skipped. */
  ran: boolean;
  idempotencyKeysDeleted: number;
  notificationsDeleted: number;
}

const DEFAULTS: RetentionConfig = {
  idempotencyKeyDays: 30,
  readNotificationDays: 90,
  batchSize: 500,
};

function positiveInt(raw: string | undefined, fallback: number): number {
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`Invalid retention config value: ${raw}`);
  }
  return value;
}

export function retentionConfigFromEnv(env: NodeJS.ProcessEnv = process.env): RetentionConfig {
  return {
    idempotencyKeyDays: positiveInt(
      env.RETENTION_IDEMPOTENCY_KEY_DAYS,
      DEFAULTS.idempotencyKeyDays
    ),
    readNotificationDays: positiveInt(
      env.RETENTION_READ_NOTIFICATION_DAYS,
      DEFAULTS.readNotificationDays
    ),
    batchSize: positiveInt(env.RETENTION_BATCH_SIZE, DEFAULTS.batchSize),
  };
}

/**
 * Deletes rows matching `where` in batches of `batchSize` until a batch comes
 * back short. Each batch is its own statement, so locks are held briefly.
 * Table/column names come only from the fixed call sites below.
 */
async function deleteInBatches(
  client: PoolClient,
  table: string,
  keyColumn: string,
  where: string,
  days: number,
  batchSize: number
): Promise<number> {
  let deleted = 0;
  for (;;) {
    const result = await client.query(
      `DELETE FROM ${table}
        WHERE ${keyColumn} IN (
          SELECT ${keyColumn} FROM ${table}
           WHERE ${where}
           ORDER BY created_at
           LIMIT $2
        )`,
      [days, batchSize]
    );
    const count = result.rowCount ?? 0;
    deleted += count;
    if (count < batchSize) return deleted;
  }
}

/**
 * Retention sweep for grow-only tables:
 *
 * - `idempotency_keys` older than the configured period (a replay after that
 *   window is treated as a new request, which is the documented trade-off);
 * - *read* `notifications` older than the configured period. Unread
 *   notifications are kept regardless of age.
 *
 * Auth challenges are not stored in the database — they live in memory with a
 * 5-minute TTL and are pruned on issue (see api/routes/auth.ts) — so there is
 * nothing to sweep for them here.
 *
 * Safe on several instances: the whole run holds a transaction-level advisory
 * lock taken with `pg_try_advisory_xact_lock`; an instance that cannot take
 * the lock skips the run instead of queueing behind it. The job is idempotent
 * — a second run immediately after deletes nothing.
 */
export async function runRetentionJob(
  config: RetentionConfig = retentionConfigFromEnv()
): Promise<RetentionResult> {
  return db.transaction(async (client) => {
    const { rows } = await client.query<{ locked: boolean }>(
      "SELECT pg_try_advisory_xact_lock(hashtext('cooplumen:retention')) AS locked"
    );
    if (!rows[0]?.locked) {
      return { ran: false, idempotencyKeysDeleted: 0, notificationsDeleted: 0 };
    }

    const idempotencyKeysDeleted = await deleteInBatches(
      client,
      'idempotency_keys',
      'key',
      "created_at < NOW() - ($1 || ' days')::interval",
      config.idempotencyKeyDays,
      config.batchSize
    );
    const notificationsDeleted = await deleteInBatches(
      client,
      'notifications',
      'id',
      "read_at IS NOT NULL AND read_at < NOW() - ($1 || ' days')::interval",
      config.readNotificationDays,
      config.batchSize
    );

    return { ran: true, idempotencyKeysDeleted, notificationsDeleted };
  });
}
