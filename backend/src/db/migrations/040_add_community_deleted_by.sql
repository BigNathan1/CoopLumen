-- Records which admin soft-deleted a community, so the "Recently deleted" list
-- and audit trail can say who did it. NULL for communities deleted before this
-- column existed and for live communities.
ALTER TABLE communities
  ADD COLUMN IF NOT EXISTS deleted_by TEXT;

ALTER TABLE communities
  DROP CONSTRAINT IF EXISTS communities_deleted_by_check;

ALTER TABLE communities
  ADD CONSTRAINT communities_deleted_by_check
  CHECK (deleted_by IS NULL OR deleted_by ~ '^G[A-Z2-7]{55}$');

-- Serves the "recently deleted" lookup, which only ever scans soft-deleted rows.
CREATE INDEX IF NOT EXISTS idx_communities_deleted_at
  ON communities (deleted_at)
  WHERE deleted_at IS NOT NULL;
