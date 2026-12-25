-- Adds the community and request correlation id to audit_log so role, token and
-- treasury actions can be filtered per community and traced back to a request.
-- community_id is deliberately not a foreign key: the trail must outlive a
-- community that is later removed.

ALTER TABLE audit_log ADD COLUMN IF NOT EXISTS community_id UUID;
ALTER TABLE audit_log ADD COLUMN IF NOT EXISTS request_id   TEXT;

CREATE INDEX IF NOT EXISTS idx_audit_community
  ON audit_log(community_id, created_at DESC);
