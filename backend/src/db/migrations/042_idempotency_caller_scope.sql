-- #1086: scope idempotency keys to the caller and support in-flight detection.
--
-- 023 created the table but no code read or wrote it, so this migration can
-- reshape it without migrating rows:
--   * `caller`      — the authenticated Stellar address the key belongs to.
--                     Keys are unique per caller, not globally, so one member
--                     can never replay (or collide with) another member's
--                     response.
--   * `request_hash`— SHA-256 of the raw request body. Reusing a key with a
--                     different body is a client bug and answers 422.
--   * `state`       — 'in_flight' while the handler runs, 'completed' once the
--                     response is stored. A concurrent duplicate therefore
--                     answers 409 instead of running the side effect twice.
--
-- response_body/status_code become nullable so the in-flight placeholder row
-- can exist before there is a response to replay.

ALTER TABLE idempotency_keys
  ADD COLUMN IF NOT EXISTS caller       TEXT,
  ADD COLUMN IF NOT EXISTS request_hash TEXT,
  ADD COLUMN IF NOT EXISTS state        TEXT NOT NULL DEFAULT 'completed';

-- Rows written under the old shape have no caller and cannot satisfy the new
-- primary key, so they go; rows already in the new shape survive a re-run.
DELETE FROM idempotency_keys WHERE caller IS NULL OR request_hash IS NULL;

-- The table has no rows (see above), so rebuilding the primary key is safe.
ALTER TABLE idempotency_keys DROP CONSTRAINT IF EXISTS idempotency_keys_pkey;
ALTER TABLE idempotency_keys ALTER COLUMN caller SET NOT NULL;
ALTER TABLE idempotency_keys ALTER COLUMN request_hash SET NOT NULL;
ALTER TABLE idempotency_keys ADD PRIMARY KEY (caller, key);

ALTER TABLE idempotency_keys
  ALTER COLUMN response_body DROP NOT NULL,
  ALTER COLUMN status_code   DROP NOT NULL;

ALTER TABLE idempotency_keys DROP CONSTRAINT IF EXISTS idempotency_keys_state_check;
ALTER TABLE idempotency_keys
  ADD CONSTRAINT idempotency_keys_state_check
  CHECK (state IN ('in_flight', 'completed'));

COMMENT ON COLUMN idempotency_keys.caller IS
  'Authenticated address the key was issued to; the primary key (caller, key) keeps replay scoped to one member.';
COMMENT ON COLUMN idempotency_keys.request_hash IS
  'SHA-256 hex of the raw request body; a repeat key with a different hash is rejected with 422.';
COMMENT ON COLUMN idempotency_keys.state IS
  'in_flight while the original request is still executing (duplicates get 409), completed once the stored response can be replayed.';

CREATE INDEX IF NOT EXISTS idx_idempotency_keys_created_at
  ON idempotency_keys (created_at);
