-- Membership join requests that community admins can approve or decline.
-- Allows prospective members to apply without an admin adding them manually,
-- while enforcing at most one pending request per (community_id, stellar_address).

CREATE TABLE IF NOT EXISTS membership_requests (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id    UUID        NOT NULL REFERENCES communities(id) ON DELETE CASCADE,
  stellar_address TEXT        NOT NULL,
  message         TEXT,
  status          TEXT        NOT NULL DEFAULT 'pending',
  decision_reason TEXT,
  decided_by      TEXT,
  decided_at      TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT membership_requests_stellar_address_check
    CHECK (stellar_address ~ '^G[A-Z2-7]{55}$'),
  CONSTRAINT membership_requests_decided_by_check
    CHECK (decided_by IS NULL OR decided_by ~ '^G[A-Z2-7]{55}$'),
  CONSTRAINT membership_requests_message_len_check
    CHECK (message IS NULL OR char_length(message) <= 500),
  CONSTRAINT membership_requests_reason_len_check
    CHECK (decision_reason IS NULL OR char_length(decision_reason) <= 500),
  CONSTRAINT membership_requests_status_check
    CHECK (status IN ('pending', 'approved', 'declined', 'withdrawn'))
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_membership_requests_pending
  ON membership_requests(community_id, stellar_address)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_membership_requests_community_status
  ON membership_requests(community_id, status, created_at DESC);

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
      'membership_request',
      'membership_request_approved',
      'membership_request_declined',
      'token_issued',
      'payment_received',
      'proposal_created',
      'proposal_passed',
      'proposal_rejected'
    )
  );
