-- Reverses 035_audit_log_community_request.sql.

DROP INDEX IF EXISTS idx_audit_community;
ALTER TABLE audit_log DROP COLUMN IF EXISTS request_id;
ALTER TABLE audit_log DROP COLUMN IF EXISTS community_id;
