import { db } from '../db';

export interface PaymentSentEvent {
  txHash: string;
  senderAddress: string;
  destinationAddress: string;
  /** `XLM` for the native asset. */
  assetCode: string;
  /** Null for the native asset. */
  assetIssuer: string | null;
  amount: string;
}

export interface TransactionConfirmation {
  eventId: string;
  eventType: 'transaction.succeeded' | 'transaction.failed';
  occurredAt: string;
  txHash: string;
  sourceAddress: string;
}

/**
 * Records a payment Horizon accepted. The payment is attributed to the community
 * that issues the asset, or to none for XLM and assets no community issues.
 *
 * Submitting the same envelope twice returns the same hash from Horizon, so a
 * hash that is already logged is left as it is.
 */
export async function logPaymentSent(event: PaymentSentEvent): Promise<void> {
  await db.query(
    `INSERT INTO transactions_log (community_id, actor_address, action, stellar_tx_hash, metadata)
     VALUES (
       (SELECT id
          FROM communities
         WHERE asset_code = $1 AND asset_issuer = $2 AND deleted_at IS NULL
         LIMIT 1),
       $3, 'payment_sent', $4, $5
     )
     ON CONFLICT (stellar_tx_hash)
       WHERE action NOT IN ('transaction_succeeded', 'transaction_failed')
       DO NOTHING`,
    [
      event.assetCode,
      event.assetIssuer,
      event.senderAddress,
      event.txHash,
      JSON.stringify({
        destination: event.destinationAddress,
        asset_code: event.assetCode,
        asset_issuer: event.assetIssuer,
        amount: event.amount,
      }),
    ]
  );
}

/**
 * Records the outcome of a transaction reported by the Stellar webhook.
 *
 * The row carries no community, because the webhook does not name one, which
 * also keeps it out of the community totals that already count the event the
 * application recorded for the same transaction.
 *
 * @returns False when the transaction was already confirmed by an earlier
 * delivery, since webhook sources redeliver.
 */
export async function logTransactionConfirmation(event: TransactionConfirmation): Promise<boolean> {
  const rows = await db.query<{ id: string }>(
    `INSERT INTO transactions_log (actor_address, action, stellar_tx_hash, metadata)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (stellar_tx_hash)
       WHERE action IN ('transaction_succeeded', 'transaction_failed')
       DO NOTHING
     RETURNING id`,
    [
      event.sourceAddress,
      event.eventType === 'transaction.succeeded' ? 'transaction_succeeded' : 'transaction_failed',
      event.txHash,
      JSON.stringify({ event_id: event.eventId, occurred_at: event.occurredAt }),
    ]
  );
  return rows.length > 0;
}
