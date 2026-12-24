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

const RETENTION_LOCK =
  "SELECT pg_try_advisory_xact_lock(hashtext('cooplumen:retention')) AS locked";

/**
 * Deletes rows matching `where` in batches of `batchSize` until a batch comes
 * back short. Each batch is its own short transaction that first takes the
 * retention advisory lock, so a batch's row locks are released as soon as it
 * commits instead of being held for the whole sweep.
 *
 * Returns the rows deleted and whether every batch got the lock. A batch that
 * cannot take the lock means another instance is sweeping, so this run stops.
 * Table/column names come only from the fixed call sites below.
 */
async function deleteInBatches(
  table: string,
  keyColumn: string,
  where: string,
  days: number,
  batchSize: number
): Promise<{ deleted: number; locked: boolean }> {
  let deleted = 0;
  for (;;) {
    const count = await db.transaction(async (client: PoolClient) => {
      const { rows } = await client.query<{ locked: boolean }>(RETENTION_LOCK);
      if (!rows[0]?.locked) return null;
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
      return result.rowCount ?? 0;
    });
    if (count === null) return { deleted, locked: false };
    deleted += count;
    if (count < batchSize) return { deleted, locked: true };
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
 * Safe on several instances: every batch takes a transaction-level advisory
 * lock with `pg_try_advisory_xact_lock`, and an instance that cannot take it
 * stops instead of queueing behind it. The job is idempotent — a second run
 * immediately after deletes nothing.
 */
export async function runRetentionJob(
  config: RetentionConfig = retentionConfigFromEnv()
): Promise<RetentionResult> {
  const keys = await deleteInBatches(
    'idempotency_keys',
    'key',
    "created_at < NOW() - ($1 || ' days')::interval",
    config.idempotencyKeyDays,
    config.batchSize
  );
  if (!keys.locked && keys.deleted === 0) {
    return { ran: false, idempotencyKeysDeleted: 0, notificationsDeleted: 0 };
  }
  const notifications = keys.locked
    ? await deleteInBatches(
        'notifications',
        'id',
        "read_at IS NOT NULL AND read_at < NOW() - ($1 || ' days')::interval",
        config.readNotificationDays,
        config.batchSize
      )
    : { deleted: 0, locked: false };

  return {
    ran: true,
    idempotencyKeysDeleted: keys.deleted,
    notificationsDeleted: notifications.deleted,
  };
}
