-- Reverses 036_add_community_deleted_by.sql.
DROP INDEX IF EXISTS idx_communities_deleted_at;
ALTER TABLE communities DROP CONSTRAINT IF EXISTS communities_deleted_by_check;
ALTER TABLE communities DROP COLUMN IF EXISTS deleted_by;
