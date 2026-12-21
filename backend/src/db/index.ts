import { Pool, PoolClient } from 'pg';
import { logger } from '../utils/logger';

const PGPOOL_MAX = parseInt(process.env.PGPOOL_MAX ?? '10', 10);
const PGPOOL_IDLE_TIMEOUT = parseInt(process.env.PGPOOL_IDLE_TIMEOUT ?? '30000', 10);
const PGPOOL_CONNECTION_TIMEOUT = parseInt(process.env.PGPOOL_CONNECTION_TIMEOUT ?? '2000', 10);
const PGPOOL_STATEMENT_TIMEOUT = parseInt(process.env.PGPOOL_STATEMENT_TIMEOUT ?? '30000', 10);
const PGPOOL_IDLE_IN_TRANSACTION_TIMEOUT = parseInt(
  process.env.PGPOOL_IDLE_IN_TRANSACTION_TIMEOUT ?? '60000',
  10
);

/** Validates and coerces a timeout value to a safe integer (ms), or returns the default. */
function validateTimeout(value: number, defaultMs: number): number {
  return !Number.isFinite(value) || value < 0 ? defaultMs : value;
}

const statementTimeoutMs = validateTimeout(PGPOOL_STATEMENT_TIMEOUT, 30000);
const idleInTransactionMs = validateTimeout(PGPOOL_IDLE_IN_TRANSACTION_TIMEOUT, 60000);

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: PGPOOL_MAX,
  idleTimeoutMillis: PGPOOL_IDLE_TIMEOUT,
  connectionTimeoutMillis: PGPOOL_CONNECTION_TIMEOUT,
  application_name: 'cooplumen-api',
  // Statement timeout will be set per-query and per-transaction below
});

pool.on('connect', (client) => {
  // Set the default timeouts on new connections from the pool.
  // Migrations will override these before BEGIN.
  client.query(`SET statement_timeout TO ${statementTimeoutMs}`).catch((err) => {
    logger.error('Failed to set statement timeout on pool connection', err);
  });
  client.query(`SET idle_in_transaction_session_timeout TO ${idleInTransactionMs}`).catch((err) => {
    logger.error('Failed to set idle_in_transaction_session_timeout on pool connection', err);
  });
});

pool.on('error', (err) => {
  logger.error('Unexpected database pool error', err);
});

export const db = {
  async connect(): Promise<void> {
    const client = await pool.connect();
    try {
      // Set statement timeout for the connection
      await client.query(`SET statement_timeout TO ${statementTimeoutMs}`);
      await client.query(`SET idle_in_transaction_session_timeout TO ${idleInTransactionMs}`);
      client.release();
    } catch (err) {
      client.release();
      throw err;
    }
    logger.info('Database pool initialised', {
      maxConnections: PGPOOL_MAX,
      idleTimeoutMs: PGPOOL_IDLE_TIMEOUT,
      connectionTimeoutMs: PGPOOL_CONNECTION_TIMEOUT,
      statementTimeoutMs,
      idleInTransactionTimeoutMs: idleInTransactionMs,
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
      // Set statement timeout for this transaction
      await client.query(`SET statement_timeout TO ${statementTimeoutMs}`);
      await client.query(`SET idle_in_transaction_session_timeout TO ${idleInTransactionMs}`);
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

  /**
   * Query with no timeout. Used by migrations only. 
   * Disables statement_timeout and idle_in_transaction_session_timeout
   * so that long-running schema operations are not cut off.
   * This should NEVER be used for application queries.
   */
  async queryUnlimited<T extends object>(text: string, params?: unknown[]): Promise<T[]> {
    const client = await pool.connect();
    try {
      // Disable timeouts for this connection
      await client.query('SET statement_timeout TO 0');
      await client.query('SET idle_in_transaction_session_timeout TO 0');
      const result = await client.query<T>(text, params);
      return result.rows;
    } finally {
      client.release();
    }
  },

  /** Drains the connection pool. Used by integration tests for clean teardown. */
  async end(): Promise<void> {
    await pool.end();
  },
};
