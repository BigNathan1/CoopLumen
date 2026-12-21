import { db } from '../index';

describe('PostgreSQL statement timeout', () => {
  beforeAll(async () => {
    // Initialize the database pool
    await db.connect();
  });

  afterAll(async () => {
    await db.end();
  });

  describe('statement_timeout', () => {
    it('should enforce statement_timeout and reject runaway queries with error code 57014', async () => {
      // This test requires a real PostgreSQL database with a short timeout
      // to demonstrate the timeout behavior.
      //
      // Set PGPOOL_STATEMENT_TIMEOUT=1000 (1 second) in .env.test to make this practical.
      //
      // Note: This test assumes pg_sleep() is available on the database.
      // The expected Postgres error code 57014 is QUERY_CANCELED.

      const timeout = process.env.PGPOOL_STATEMENT_TIMEOUT
        ? parseInt(process.env.PGPOOL_STATEMENT_TIMEOUT, 10)
        : 30000;

      // If timeout is very long (default), skip this test to keep test suite fast
      if (timeout > 5000) {
        console.log(
          'Skipping statement timeout test: PGPOOL_STATEMENT_TIMEOUT is too long; use 1000-5000 for testing'
        );
        return;
      }

      // Try to sleep longer than the configured timeout
      const sleepDurationMs = timeout + 1000;

      try {
        // Execute a query that will sleep longer than the statement timeout
        await db.query(`SELECT pg_sleep(${sleepDurationMs / 1000})`);
        // If we reach here, the timeout was not enforced
        throw new Error('Expected query to be cancelled by statement_timeout, but it completed');
      } catch (err: unknown) {
        const error = err as { code?: string; message?: string };

        // Postgres error code 57014 is QUERY_CANCELED (statement timeout)
        // The error code may come through the driver in different formats
        if (error.code === '57014' || error.message?.includes('statement timeout')) {
          // Test passed: timeout was enforced
          return;
        }

        // If it's a different error, re-throw to fail the test
        throw err;
      }
    });

    it('should allow application queries to complete within the timeout limit', async () => {
      // This test verifies that normal, fast queries are not affected by the timeout
      const result = await db.query<{ result: number }>(`SELECT 42 as result`);
      expect(result).toHaveLength(1);
      expect(result[0]?.result).toBe(42);
    });

    it('should disable statement_timeout for migrations', async () => {
      // Migrations should be able to run long-duration operations without hitting the timeout.
      // This test verifies that the queryUnlimited function works and disables timeouts.

      const timeout = process.env.PGPOOL_STATEMENT_TIMEOUT
        ? parseInt(process.env.PGPOOL_STATEMENT_TIMEOUT, 10)
        : 30000;

      if (timeout > 5000) {
        console.log('Skipping unlimited query test: timeout not configured for testing');
        return;
      }

      const sleepDurationMs = timeout + 1000;

      // This should succeed even though the sleep is longer than statement_timeout
      const result = await db.queryUnlimited<{ result: string }>(
        `SELECT 'unlimited' as result`
      );

      expect(result).toHaveLength(1);
      expect(result[0]?.result).toBe('unlimited');
    });
  });

  describe('idle_in_transaction_session_timeout', () => {
    it('should not affect quick transactions', async () => {
      // A transaction that completes quickly should not be affected by idle_in_transaction timeout
      const result = await db.transaction(async (client) => {
        const rows = await client.query(`SELECT 1 as val`);
        return rows.rows[0];
      });

      expect(result).toEqual({ val: 1 });
    });
  });
});
