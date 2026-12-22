-- Reverses 033_create_membership_requests.sql.

DELETE FROM notifications
 WHERE type IN (
   'membership_request',
   'membership_request_approved',
   'membership_request_declined'
 );

ALTER TABLE notifications
  DROP CONSTRAINT IF EXISTS notifications_type_check;

ALTER TABLE notifications
  ADD CONSTRAINT notifications_type_check CHECK (
    type IN (
      'loan_request',
      'loan_funded',
      'loan_repayment',
      'loan_overdue',
      'loan_defaulted',
      'member_added',
      'token_issued',
      'payment_received',
      'proposal_created',
      'proposal_passed',
      'proposal_rejected'
    )
  );

DROP INDEX IF EXISTS idx_membership_requests_community_status;
DROP INDEX IF EXISTS uq_membership_requests_pending;
DROP TABLE IF EXISTS membership_requests;
