-- Reverses 042_idempotency_caller_scope.sql, restoring the shape 023 created.
-- The caller/request_hash/state columns hold no data worth preserving: the
-- table only stores replayed responses for keys that are useless once the
-- schema reverts.

-- In-flight rows would block the NOT NULL restore and two callers' rows with
-- the same key would block the single-column primary key, so the table's data
-- is cleared.
DELETE FROM idempotency_keys;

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
