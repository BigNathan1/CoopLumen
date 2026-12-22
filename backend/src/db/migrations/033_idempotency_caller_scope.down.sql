-- Reverses 033_idempotency_caller_scope.sql, restoring the shape 023 created.
-- The caller/request_hash/state columns hold no data worth preserving: the
-- table only stores replayed responses for keys that are useless once the
-- schema reverts.

-- In-flight rows have no response to replay and would block the NOT NULL
-- restore below, so they are dropped with the rest of the table's data.
DELETE FROM idempotency_keys WHERE state = 'in_flight';

DROP INDEX IF EXISTS idx_idempotency_keys_created_at;

ALTER TABLE idempotency_keys DROP CONSTRAINT IF EXISTS idempotency_keys_state_check;
ALTER TABLE idempotency_keys DROP CONSTRAINT IF EXISTS idempotency_keys_pkey;

ALTER TABLE idempotency_keys
  DROP COLUMN IF EXISTS state,
  DROP COLUMN IF EXISTS request_hash,
  DROP COLUMN IF EXISTS caller;

ALTER TABLE idempotency_keys
  ALTER COLUMN response_body SET NOT NULL,
  ALTER COLUMN status_code   SET NOT NULL;

ALTER TABLE idempotency_keys ADD PRIMARY KEY (key);
