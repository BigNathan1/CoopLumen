
-- Performance indexes for frequently used listing and history queries.
--
-- The existing single-column indexes support filtering, but do not fully
-- support the combined filter + newest-first ordering used by these endpoints.

-- GET /api/v1/loans?communityId=...
-- WHERE community_id = $1
-- ORDER BY created_at DESC
CREATE INDEX IF NOT EXISTS idx_loans_community_created_at
  ON loans (community_id, created_at DESC);

-- GET /api/v1/balances/:publicKey/history
-- WHERE actor_address = $1
-- ORDER BY created_at DESC
CREATE INDEX IF NOT EXISTS idx_transactions_log_actor_created_at
  ON transactions_log (actor_address, created_at DESC);
