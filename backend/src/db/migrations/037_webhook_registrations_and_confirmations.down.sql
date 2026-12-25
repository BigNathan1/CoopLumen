-- Confirmation rows cannot exist under the original constraints.
DELETE FROM transactions_log
 WHERE action IN ('transaction_succeeded', 'transaction_failed');

DROP INDEX IF EXISTS uq_txlog_confirmation_tx_hash;
DROP INDEX IF EXISTS uq_txlog_event_tx_hash;

ALTER TABLE transactions_log
  DROP CONSTRAINT IF EXISTS transactions_log_stellar_tx_hash_key;
ALTER TABLE transactions_log
  ADD CONSTRAINT transactions_log_stellar_tx_hash_key UNIQUE (stellar_tx_hash);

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
      'loan_defaulted'
    )
  );

DROP TABLE IF EXISTS webhook_registrations;
