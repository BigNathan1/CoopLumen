/**
 * Integration test: runs the transactions_log writers against a real PostgreSQL
 * database, because their ON CONFLICT clauses depend on the partial indexes from
 * migration 035. Requires DATABASE_URL pointing at a migrated database; skipped
 * automatically when DATABASE_URL is not set.
 */

import { Pool, PoolClient } from 'pg';
import { db } from '..';
import { logPaymentSent, logTransactionConfirmation } from '../../services/transactionLog';
import { createCommunity, makeTestPool, truncateAll } from '../../testing/fixtures';

const describeIf = process.env.DATABASE_URL ? describe : describe.skip;

const SENDER = `G${'A'.repeat(55)}`;
const DESTINATION = `G${'B'.repeat(55)}`;
const TX_HASH = 'a'.repeat(64);

const PAYMENT = {
  txHash: TX_HASH,
  senderAddress: SENDER,
  destinationAddress: DESTINATION,
  assetCode: 'XLM',
  assetIssuer: null,
  amount: '2.5000000',
};
const CONFIRMATION = {
  eventId: 'evt-1',
  eventType: 'transaction.succeeded' as const,
  occurredAt: '2026-01-01T00:00:00.000Z',
  txHash: TX_HASH,
  sourceAddress: SENDER,
};

describeIf('transactions_log writers (integration)', () => {
  let pool: Pool;
  let client: PoolClient;

  const loggedActions = async (): Promise<string[]> => {
    const { rows } = await client.query<{ action: string }>(
      'SELECT action FROM transactions_log WHERE stellar_tx_hash = $1 ORDER BY action',
      [TX_HASH]
    );
    return rows.map((row) => row.action);
  };

  beforeAll(async () => {
    pool = makeTestPool();
    client = await pool.connect();
  });

  beforeEach(async () => {
    await truncateAll(client);
  });

  afterAll(async () => {
    await truncateAll(client);
    client.release();
    await pool.end();
    await db.end();
  });

  it('logs a payment once when the same transaction is submitted again', async () => {
    await logPaymentSent(PAYMENT);
    await logPaymentSent(PAYMENT);

    expect(await loggedActions()).toEqual(['payment_sent']);
  });

  it('attributes a payment to the community that issues the asset', async () => {
    const community = await createCommunity(client);

    await logPaymentSent({
      ...PAYMENT,
      assetCode: community.asset_code,
      assetIssuer: community.asset_issuer,
    });

    const { rows } = await client.query('SELECT community_id, metadata FROM transactions_log');
    expect(rows).toEqual([
      {
        community_id: community.id,
        metadata: {
          destination: DESTINATION,
          asset_code: community.asset_code,
          asset_issuer: community.asset_issuer,
          amount: '2.5000000',
        },
      },
    ]);
  });

  it('logs a confirmation once however often it is delivered', async () => {
    expect(await logTransactionConfirmation(CONFIRMATION)).toBe(true);
    expect(await logTransactionConfirmation({ ...CONFIRMATION, eventId: 'evt-2' })).toBe(false);

    expect(await loggedActions()).toEqual(['transaction_succeeded']);
  });

  it('keeps the payment and its confirmation, whichever is written first', async () => {
    await logTransactionConfirmation(CONFIRMATION);
    await logPaymentSent(PAYMENT);
    expect(await loggedActions()).toEqual(['payment_sent', 'transaction_succeeded']);

    await truncateAll(client);
    await logPaymentSent(PAYMENT);
    await logTransactionConfirmation(CONFIRMATION);
    expect(await loggedActions()).toEqual(['payment_sent', 'transaction_succeeded']);
  });

  it('still rejects two application events for one transaction', async () => {
    await logPaymentSent(PAYMENT);

    await expect(
      client.query(
        `INSERT INTO transactions_log (action, stellar_tx_hash) VALUES ('loan_disbursed', $1)`,
        [TX_HASH]
      )
    ).rejects.toThrow(/uq_txlog_event_tx_hash/);
  });
});
