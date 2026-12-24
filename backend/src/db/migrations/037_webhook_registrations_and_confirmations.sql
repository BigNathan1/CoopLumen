-- Endpoints registered through POST /api/v1/webhooks to be notified about
-- transaction confirmations.
CREATE TABLE IF NOT EXISTS webhook_registrations (
  id             UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_address  TEXT        NOT NULL,
  url            TEXT        NOT NULL,
  event_types    TEXT[]      NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT webhook_registrations_owner_url_key UNIQUE (owner_address, url),
  CONSTRAINT webhook_registrations_url_check CHECK (url ~* '^https://'),
  CONSTRAINT webhook_registrations_event_types_check CHECK (
    cardinality(event_types) > 0
    AND event_types <@ ARRAY['transaction.succeeded', 'transaction.failed']
  )
);

-- Confirmations reported by the Stellar webhook get actions of their own, so
-- they are never mistaken for the business event the application recorded.
ALTER TABLE transactions_log
  DROP CONSTRAINT IF EXISTS transactions_log_action_check;

ALTER TABLE transactions_log
  ADD CONSTRAINT transactions_log_action_check CHECK (
    action IN (
      'community_created',
      'member_added',
      'member_removed',
      'token_issued',
      'payment_sent',
      'trustline_established',
      'trustline_removed',
      'loan_created',
      'loan_disbursed',
      'loan_repayment',
      'loan_closed',
      'loan_defaulted',
      'transaction_succeeded',
      'transaction_failed'
    )
  );

-- One transaction can now have two rows: the event the application recorded and
-- the confirmation from the webhook, in either order. A single UNIQUE on the
-- hash would make whichever is written second fail, so uniqueness is enforced
-- within each kind instead.
ALTER TABLE transactions_log
  DROP CONSTRAINT IF EXISTS transactions_log_stellar_tx_hash_key;

CREATE UNIQUE INDEX IF NOT EXISTS uq_txlog_event_tx_hash
  ON transactions_log (stellar_tx_hash)
  WHERE action NOT IN ('transaction_succeeded', 'transaction_failed');

CREATE UNIQUE INDEX IF NOT EXISTS uq_txlog_confirmation_tx_hash
  ON transactions_log (stellar_tx_hash)
  WHERE action IN ('transaction_succeeded', 'transaction_failed');
