-- Reverses 036_add_performance_indexes.sql.

DROP INDEX IF EXISTS idx_transactions_log_actor_created_at;
DROP INDEX IF EXISTS idx_loans_community_created_at;
