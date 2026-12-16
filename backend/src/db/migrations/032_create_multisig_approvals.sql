-- One row per co-signer approval of a multisig request.
--
-- Until now a request only kept a running `current_signatures` counter, with
-- no record of who signed, so the same caller could approve repeatedly and
-- the counter could not be checked. The counter is now derived from this
-- table, and the unique constraint makes a second approval by the same
-- signer impossible.

CREATE TABLE IF NOT EXISTS multisig_approvals (
  request_id      UUID        NOT NULL REFERENCES multisig_requests(id) ON DELETE CASCADE,
  signer_address  TEXT        NOT NULL,
  approved_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  PRIMARY KEY (request_id, signer_address),

  CONSTRAINT multisig_approvals_signer_address_check
    CHECK (signer_address ~ '^G[A-Z2-7]{55}$')
);

-- Who rejected or cancelled a request, for accountability.
ALTER TABLE multisig_requests
  ADD COLUMN IF NOT EXISTS rejected_by TEXT;

-- Signature counts recorded before this migration were not tied to any signer
-- and could have been inflated by anyone. Requests that have not run yet go
-- back to pending with no signatures, so they must be approved again under
-- the new, verified rules. Executed, rejected, expired and cancelled requests
-- are left as they are.
UPDATE multisig_requests
   SET current_signatures = 0,
       status = 'pending'
 WHERE status IN ('pending', 'approved');
