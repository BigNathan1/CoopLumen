-- #1124: a clawback recovery must be authorized by a multisig request made for
-- that exact recovery, and each approval may authorize only one recovery.

ALTER TABLE multisig_requests
  DROP CONSTRAINT IF EXISTS multisig_requests_action_check;

ALTER TABLE multisig_requests
  ADD CONSTRAINT multisig_requests_action_check
    CHECK (action IN (
      'payment',
      'token_issue',
      'trustline',
      'settings_update',
      'member_role_change',
      'signer_update',
      'clawback_recovery'
    ));

-- One row per approval spent on a recovery. The primary key on the approval
-- makes a second recovery citing the same request fail, even under races.
CREATE TABLE IF NOT EXISTS clawback_recoveries (
  multisig_request_id  UUID        PRIMARY KEY REFERENCES multisig_requests(id) ON DELETE CASCADE,
  community_id         UUID        NOT NULL REFERENCES communities(id) ON DELETE CASCADE,
  issuer_public_key    TEXT        NOT NULL,
  asset_code           TEXT        NOT NULL,
  from_public_key      TEXT        NOT NULL,
  to_public_key        TEXT        NOT NULL,
  amount               TEXT        NOT NULL,
  built_by             TEXT,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_clawback_recoveries_community
  ON clawback_recoveries(community_id, created_at DESC);
