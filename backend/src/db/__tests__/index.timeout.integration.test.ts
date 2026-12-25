/**
 * Integration test: a pool built with a short PGPOOL_STATEMENT_TIMEOUT cancels
 * a statement that runs longer (Postgres error 57014), and the session
 * settings show both timeouts. Requires DATABASE_URL; skipped without it.
 */

const RUN = Boolean(process.env.DATABASE_URL);
const describeIf = RUN ? describe : describe.skip;

describeIf('db pool timeouts (integration)', () => {
  const saved = { ...process.env };
  let db: typeof import('../index').db;

  beforeAll(() => {
    process.env.PGPOOL_STATEMENT_TIMEOUT = '200';
    process.env.PGPOOL_IDLE_IN_TRANSACTION_TIMEOUT = '400';
    jest.isolateModules(() => {
      ({ db } = require('../index') as typeof import('../index'));
    });
  });

  afterAll(async () => {
    process.env = { ...saved };
    await db.end();
  });

  it('applies both timeouts to pooled sessions', async () => {
    const [row] = await db.query<{ statement: string; idle: string }>(
      `SELECT current_setting('statement_timeout') AS statement,
              current_setting('idle_in_transaction_session_timeout') AS idle`
    );

    expect(row).toEqual({ statement: '200ms', idle: '400ms' });
  });

  it('cancels a statement that runs past the timeout with 57014', async () => {
    await expect(db.query('SELECT pg_sleep(1)')).rejects.toMatchObject({ code: '57014' });
  });

  it('lets fast queries and transactions complete', async () => {
    const rows = await db.query<{ value: number }>('SELECT 42 AS value');
    const inTransaction = await db.transaction(async (client) => {
      const result = await client.query<{ value: number }>('SELECT 1 AS value');
      return result.rows[0];
    });

    expect(rows).toEqual([{ value: 42 }]);
    expect(inTransaction).toEqual({ value: 1 });
  });
});
