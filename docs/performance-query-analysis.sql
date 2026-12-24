
-- CoopLumen database performance investigation
--
-- Run against a representative staging database.
-- pg_stat_statements must be enabled by the PostgreSQL administrator
-- through shared_preload_libraries before this view can be queried.

-- 1. Confirm whether pg_stat_statements is available.
SHOW shared_preload_libraries;

-- 2. Enable the extension if it is installed and permitted.
-- This does not replace the shared_preload_libraries configuration.
CREATE EXTENSION IF NOT EXISTS pg_stat_statements;

-- 3. Identify the ten most-called statements in the current database.
SELECT
  queryid,
  calls,
  ROUND(total_exec_time::numeric, 2) AS total_exec_ms,
  ROUND(mean_exec_time::numeric, 2) AS mean_exec_ms,
  ROUND(max_exec_time::numeric, 2) AS max_exec_ms,
  rows,
  shared_blks_hit,
  shared_blks_read,
  LEFT(query, 1500) AS normalized_query
FROM pg_stat_statements
WHERE dbid = (
  SELECT oid
  FROM pg_database
  WHERE datname = current_database()
)
  AND query NOT ILIKE '%pg_stat_statements%'
ORDER BY calls DESC
LIMIT 10;

-- 4. Examine the community loan listing query.
-- Replace the UUID with an existing community ID.
EXPLAIN (ANALYZE, BUFFERS, WAL, SETTINGS)
SELECT *
FROM loans
WHERE community_id = 'REPLACE_WITH_EXISTING_COMMUNITY_UUID'
ORDER BY created_at DESC
LIMIT 20;

-- 5. Examine the account transaction history query.
-- Replace the address with an existing Stellar public key.
EXPLAIN (ANALYZE, BUFFERS, WAL, SETTINGS)
SELECT
  id,
  community_id,
  actor_address,
  action,
  stellar_tx_hash,
  metadata,
  created_at
FROM transactions_log
WHERE actor_address = 'REPLACE_WITH_EXISTING_STELLAR_PUBLIC_KEY'
ORDER BY created_at DESC
LIMIT 20;

-- 6. Inspect indexes after the migration.
SELECT
  schemaname,
  tablename,
  indexname,
  indexdef
FROM pg_indexes
WHERE schemaname = 'public'
  AND tablename IN ('loans', 'transactions_log')
ORDER BY tablename, indexname;

-- 7. Check index usage after the test workload.
SELECT
  relname AS table_name,
  indexrelname AS index_name,
  idx_scan,
  idx_tup_read,
  idx_tup_fetch
FROM pg_stat_user_indexes
WHERE relname IN ('loans', 'transactions_log')
ORDER BY relname, idx_scan DESC;
