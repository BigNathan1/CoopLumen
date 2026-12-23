-- Shareable invite links for communities.
-- Raw invite tokens are returned once on creation and never persisted; only
-- their SHA-256 hex digest (`token_hash`) is stored.

CREATE TABLE IF NOT EXISTS community_invites (
  id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id UUID        NOT NULL REFERENCES communities(id) ON DELETE CASCADE,
  token_hash   TEXT        NOT NULL UNIQUE,
  created_by   TEXT        NOT NULL,
  max_uses     INTEGER,
  uses_count   INTEGER     NOT NULL DEFAULT 0,
  expires_at   TIMESTAMPTZ,
  revoked_at   TIMESTAMPTZ,
  revoked_by   TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT community_invites_created_by_check
    CHECK (created_by ~ '^G[A-Z2-7]{55}$'),
  CONSTRAINT community_invites_revoked_by_check
    CHECK (revoked_by IS NULL OR revoked_by ~ '^G[A-Z2-7]{55}$'),
  CONSTRAINT community_invites_max_uses_check
    CHECK (max_uses IS NULL OR max_uses > 0),
  CONSTRAINT community_invites_uses_count_check
    CHECK (uses_count >= 0)
);

CREATE INDEX IF NOT EXISTS idx_community_invites_community
  ON community_invites(community_id, created_at DESC);
