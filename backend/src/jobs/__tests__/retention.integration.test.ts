/**
 * Integration test: seeds old and new rows in idempotency_keys and
 * notifications and asserts the retention job deletes only the old ones.
 * Requires DATABASE_URL pointing at a migrated database; skipped
 * automatically when DATABASE_URL is not set.
 */

import { Pool, PoolClient } from 'pg';
import { makeTestPool, truncateAll } from '../../testing/fixtures';
import { runRetentionJob } from '../retention';

const RUN = Boolean(process.env.DATABASE_URL);
const describeIf = RUN ? describe : describe.skip;

const ADDRESS = 'G' + 'F'.repeat(55);
const CONFIG = { idempotencyKeyDays: 30, readNotificationDays: 90, batchSize: 2 };

describeIf('retention job (integration)', () => {
  let pool: Pool;
  let client: PoolClient;

  beforeAll(async () => {
    pool = makeTestPool();
    client = await pool.connect();
    await truncateAll(client);
  });

  afterAll(async () => {
    await truncateAll(client);
    await client.query('TRUNCATE TABLE idempotency_keys');
    client.release();
    await pool.end();
  });

  beforeEach(async () => {
    await truncateAll(client);
    // truncateAll leaves idempotency_keys alone; clear it so each test seeds fresh keys.
    await client.query('TRUNCATE TABLE idempotency_keys');
  });

  async function seed(): Promise<void> {
    // 3 expired keys (more than one batch) and 1 fresh key.
    for (const [key, ageDays] of [
      ['old-1', 31],
      ['old-2', 60],
      ['old-3', 90],
      ['fresh', 1],
    ] as const) {
      await client.query(
        `INSERT INTO idempotency_keys
           (caller, key, endpoint, request_hash, state, response_body, status_code, created_at)
         VALUES ($1, $2, '/test', 'hash', 'completed', '{}'::jsonb, 200,
                 NOW() - ($3 || ' days')::interval)`,
        [ADDRESS, key, ageDays]
      );
    }
    // Read long ago (goes), read recently (stays), unread and old (stays).
    for (const [title, readAgeDays] of [
      ['read-old', 91],
      ['read-fresh', 1],
      ['unread-old', null],
    ] as const) {
      await client.query(
        `INSERT INTO notifications
           (stellar_address, community_id, type, title, created_at, read_at)
         VALUES ($1, NULL, 'member_added', $2,
                 NOW() - INTERVAL '120 days',
                 CASE WHEN $3::int IS NULL THEN NULL
                      ELSE NOW() - ($3 || ' days')::interval END)`,
        [ADDRESS, title, readAgeDays]
      );
    }
  }

  it('deletes only rows past their retention period, across batches', async () => {
    await seed();

    const result = await runRetentionJob(CONFIG);

    expect(result).toEqual({
      ran: true,
      idempotencyKeysDeleted: 3,
      notificationsDeleted: 1,
    });
    const keys = await client.query<{ key: string }>(
      'SELECT key FROM idempotency_keys ORDER BY key'
    );
    expect(keys.rows.map((r) => r.key)).toEqual(['fresh']);
    const notes = await client.query<{ title: string }>(
      'SELECT title FROM notifications ORDER BY title'
    );
    expect(notes.rows.map((r) => r.title)).toEqual(['read-fresh', 'unread-old']);
  });

  it('is idempotent on a second run', async () => {
    await seed();
    await runRetentionJob(CONFIG);

    const second = await runRetentionJob(CONFIG);

    expect(second).toEqual({
      ran: true,
      idempotencyKeysDeleted: 0,
      notificationsDeleted: 0,
    });
  });

  it('skips and deletes nothing while another instance holds the lock', async () => {
    await seed();
    const other = await pool.connect();
    try {
      await other.query('BEGIN');
      await other.query("SELECT pg_advisory_xact_lock(hashtext('cooplumen:retention'))");

      const result = await runRetentionJob(CONFIG);

      expect(result).toEqual({ ran: false, idempotencyKeysDeleted: 0, notificationsDeleted: 0 });
      const keys = await client.query('SELECT key FROM idempotency_keys');
      expect(keys.rowCount).toBe(4);
    } finally {
      await other.query('ROLLBACK');
      other.release();
    }
  });
});
