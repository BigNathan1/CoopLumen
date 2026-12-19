-- Reverses 032_create_multisig_approvals.sql. The signature counts that the
-- up migration reset cannot be restored: they were not attributable to any
-- signer, which is why they were reset.

ALTER TABLE multisig_requests
  DROP COLUMN IF EXISTS rejected_by;

DROP TABLE IF EXISTS multisig_approvals;
