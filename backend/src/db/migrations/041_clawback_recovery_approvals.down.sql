DROP TABLE IF EXISTS clawback_recoveries;

DELETE FROM multisig_requests WHERE action = 'clawback_recovery';

ALTER TABLE multisig_requests
  DROP CONSTRAINT IF EXISTS multisig_requests_action_check;

ALTER TABLE multisig_requests
  ADD CONSTRAINT multisig_requests_action_check
    CHECK (action IN (
      'payment',
      'token_issue',
      'trustline',
      'settings_update',
      'member_role_change',
      'signer_update'
    ));
