import { Pool, PoolClient } from 'pg';
import { logger } from '../utils/logger';

const PGPOOL_MAX = parseInt(process.env.PGPOOL_MAX ?? '10', 10);
const PGPOOL_IDLE_TIMEOUT = parseInt(process.env.PGPOOL_IDLE_TIMEOUT ?? '30000', 10);
const PGPOOL_CONNECTION_TIMEOUT = parseInt(process.env.PGPOOL_CONNECTION_TIMEOUT ?? '2000', 10);

/** Reads a timeout in milliseconds, falling back to the default when unset or invalid. */
function timeoutFromEnv(name: string, defaultMs: number): number {
  const value = Number(process.env[name]);
  return process.env[name] !== undefined && Number.isInteger(value) && value >= 0
    ? value
    : defaultMs;
}

// Cancel runaway statements and end sessions left idle inside a transaction
// (which hold locks). Every pooled connection gets these at connect time.
// Migrations use their own pool in migrate.ts and are not limited.
const PGPOOL_STATEMENT_TIMEOUT = timeoutFromEnv('PGPOOL_STATEMENT_TIMEOUT', 30000);
const PGPOOL_IDLE_IN_TRANSACTION_TIMEOUT = timeoutFromEnv(
  'PGPOOL_IDLE_IN_TRANSACTION_TIMEOUT',
  60000
);

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: PGPOOL_MAX,
  idleTimeoutMillis: PGPOOL_IDLE_TIMEOUT,
  connectionTimeoutMillis: PGPOOL_CONNECTION_TIMEOUT,
  application_name: 'cooplumen-api',
  statement_timeout: PGPOOL_STATEMENT_TIMEOUT,
  idle_in_transaction_session_timeout: PGPOOL_IDLE_IN_TRANSACTION_TIMEOUT,
});

pool.on('error', (err) => {
  logger.error('Unexpected database pool error', err);
});

export const db = {
  async connect(): Promise<void> {
    const client = await pool.connect();
    client.release();
    logger.info('Database pool initialised', {
      maxConnections: PGPOOL_MAX,
      idleTimeoutMs: PGPOOL_IDLE_TIMEOUT,
      connectionTimeoutMs: PGPOOL_CONNECTION_TIMEOUT,
      statementTimeoutMs: PGPOOL_STATEMENT_TIMEOUT,
      idleInTransactionTimeoutMs: PGPOOL_IDLE_IN_TRANSACTION_TIMEOUT,
      environment: process.env.NODE_ENV ?? 'development',
    });
  },

  async query<T extends object>(text: string, params?: unknown[]): Promise<T[]> {
    const start = Date.now();
    const result = await pool.query<T>(text, params);
    logger.info('Query executed', {
      duration: Date.now() - start,
      rows: result.rowCount,
    });
    return result.rows;
  },

  async transaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      // A failed ROLLBACK must not mask the error that caused it.
      try {
        await client.query('ROLLBACK');
      } catch (rollbackErr) {
        logger.error('Transaction rollback failed', rollbackErr);
      }
      throw err;
    } finally {
      client.release();
    }
  },

  async ping(): Promise<boolean> {
    try {
      await pool.query('SELECT 1');
      return true;
    } catch {
      return false;
    }
  },

  /** Drains the connection pool. Used by integration tests for clean teardown. */
  async end(): Promise<void> {
    await pool.end();
  },
};
