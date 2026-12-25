import { PoolClient } from 'pg';
import { db } from '../../db';
import { retentionConfigFromEnv, runRetentionJob } from '../retention';

jest.mock('../../db', () => ({
  db: {
    query: jest.fn(),
    transaction: jest.fn(),
  },
}));

const mockDb = db as unknown as { transaction: jest.Mock };

function mockClient(locked: boolean, deleteCounts: number[]) {
  const calls: Array<{ sql: string; params: unknown[] }> = [];
  let deleteIndex = 0;
  const client = {
    query: jest.fn(async (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params });
      if (sql.includes('pg_try_advisory_xact_lock')) {
        return { rows: [{ locked }], rowCount: 1 };
      }
      const rowCount = deleteCounts[deleteIndex++] ?? 0;
      return { rows: [], rowCount };
    }),
  } as unknown as PoolClient;
  mockDb.transaction.mockImplementation(async (fn: (client: PoolClient) => Promise<unknown>) =>
    fn(client)
  );
  return calls;
}

describe('runRetentionJob', () => {
  beforeEach(() => jest.clearAllMocks());

  it('deletes in batches until a batch comes back short', async () => {
    // idempotency_keys: 2 full batches + short batch; notifications: short.
    const calls = mockClient(true, [2, 2, 1, 1]);

    const result = await runRetentionJob({
      idempotencyKeyDays: 30,
      readNotificationDays: 90,
      batchSize: 2,
    });

    expect(result).toEqual({
      ran: true,
      idempotencyKeysDeleted: 5,
      notificationsDeleted: 1,
    });
    const deletes = calls.filter((c) => c.sql.includes('DELETE FROM'));
    expect(deletes).toHaveLength(4);
    expect(deletes[0].sql).toContain('idempotency_keys');
    expect(deletes[0].params).toEqual([30, 2]);
    expect(deletes[3].sql).toContain('notifications');
    expect(deletes[3].sql).toContain('read_at IS NOT NULL');
    expect(deletes[3].params).toEqual([90, 2]);
  });

  it('commits each batch in its own transaction so row locks are short-lived', async () => {
    mockClient(true, [2, 2, 1, 0]);

    await runRetentionJob({ idempotencyKeyDays: 30, readNotificationDays: 90, batchSize: 2 });

    // Three idempotency batches and one notifications batch, one transaction each.
    expect(mockDb.transaction).toHaveBeenCalledTimes(4);
  });

  it('is idempotent: a run with nothing old deletes nothing', async () => {
    mockClient(true, [0, 0]);

    const result = await runRetentionJob({
      idempotencyKeyDays: 30,
      readNotificationDays: 90,
      batchSize: 500,
    });

    expect(result).toEqual({
      ran: true,
      idempotencyKeysDeleted: 0,
      notificationsDeleted: 0,
    });
  });

  it('skips when another instance holds the advisory lock', async () => {
    const calls = mockClient(false, []);

    const result = await runRetentionJob();

    expect(result.ran).toBe(false);
    expect(calls.filter((c) => c.sql.includes('DELETE FROM'))).toHaveLength(0);
  });
});

describe('retentionConfigFromEnv', () => {
  it('uses documented defaults when unset', () => {
    expect(retentionConfigFromEnv({})).toEqual({
      idempotencyKeyDays: 30,
      readNotificationDays: 90,
      batchSize: 500,
    });
  });

  it('reads per-table periods from config', () => {
    expect(
      retentionConfigFromEnv({
        RETENTION_IDEMPOTENCY_KEY_DAYS: '7',
        RETENTION_READ_NOTIFICATION_DAYS: '180',
        RETENTION_BATCH_SIZE: '100',
      })
    ).toEqual({
      idempotencyKeyDays: 7,
      readNotificationDays: 180,
      batchSize: 100,
    });
  });

  it('rejects non-positive values instead of deleting everything', () => {
    expect(() => retentionConfigFromEnv({ RETENTION_IDEMPOTENCY_KEY_DAYS: '0' })).toThrow(
      /Invalid retention config/
    );
    expect(() => retentionConfigFromEnv({ RETENTION_BATCH_SIZE: 'many' })).toThrow(
      /Invalid retention config/
    );
  });
});
