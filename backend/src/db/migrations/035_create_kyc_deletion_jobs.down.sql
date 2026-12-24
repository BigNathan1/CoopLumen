-- Reverses 035_create_kyc_deletion_jobs.sql.

DROP TRIGGER IF EXISTS kyc_deletion_jobs_updated_at ON kyc_deletion_jobs;
DROP INDEX IF EXISTS idx_kyc_deletion_jobs_address;
DROP INDEX IF EXISTS idx_kyc_deletion_jobs_retry;
DROP TABLE IF EXISTS kyc_deletion_jobs;
