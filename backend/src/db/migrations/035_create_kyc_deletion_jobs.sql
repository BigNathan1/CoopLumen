-- Records retryable SEP-12 customer deletion jobs when a provider
-- DELETE /customer/:account call fails during account deletion.

CREATE TABLE IF NOT EXISTS kyc_deletion_jobs (
  id                  UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  stellar_address     TEXT        NOT NULL,
  provider            TEXT        NOT NULL DEFAULT 'sep12',
  provider_reference  TEXT,
  status              TEXT        NOT NULL DEFAULT 'pending',
  attempts            INTEGER     NOT NULL DEFAULT 1,
  max_attempts        INTEGER     NOT NULL DEFAULT 5,
  last_error          TEXT,
  next_retry_at       TIMESTAMPTZ NOT NULL DEFAULT NOW() + INTERVAL '5 minutes',
  completed_at        TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT kyc_deletion_jobs_status_check CHECK (
    status IN ('pending', 'completed', 'failed')
  ),
  CONSTRAINT kyc_deletion_jobs_stellar_address_check CHECK (
    stellar_address ~ '^G[A-Z2-7]{55}$'
  ),
  CONSTRAINT kyc_deletion_jobs_attempts_check CHECK (
    attempts >= 0 AND max_attempts > 0
  )
);

CREATE INDEX IF NOT EXISTS idx_kyc_deletion_jobs_retry
  ON kyc_deletion_jobs(status, next_retry_at)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_kyc_deletion_jobs_address
  ON kyc_deletion_jobs(stellar_address);

DROP TRIGGER IF EXISTS kyc_deletion_jobs_updated_at ON kyc_deletion_jobs;
CREATE TRIGGER kyc_deletion_jobs_updated_at
  BEFORE UPDATE ON kyc_deletion_jobs
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

COMMENT ON TABLE kyc_deletion_jobs IS
  'Retry queue for SEP-12 customer deletion requests that failed during account erasure.';
