'use client';

import { useState } from 'react';
import { Alert } from '@/components/ui/Alert';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { LoadingSkeleton } from '@/components/ui/LoadingSkeleton';
import { requestRaw } from '@/lib/api';
import styles from './TrustlineApprovalPanel.module.css';

export interface MemberTrustlineState {
  trustorPublicKey: string;
  isAuthorized: boolean;
}

export interface TrustlineApprovalPanelProps {
  communityId?: string;
  assetCode: string;
  issuerPublicKey: string;
  /** Whether the viewer is an admin/treasurer able to approve trustlines. */
  isAdmin: boolean;
  /** Current viewer's trustline authorization state (for non-admin member view). */
  memberTrustlineAuthorized?: boolean;
  /** Member trustlines for the admin approval list. */
  pendingTrustlines?: MemberTrustlineState[];
  isLoading?: boolean;
  /** Optional callback to sign/submit the built XDR (e.g. Freighter wallet signing). */
  onBuiltXdr?: (xdr: string, trustorPublicKey: string) => Promise<void> | void;
}

/**
 * Displays the member "pending approval" state for `AUTH_REQUIRED` community
 * tokens, and lets admins build `setTrustLineFlags` approvals for pending members.
 */
export function TrustlineApprovalPanel({
  communityId,
  assetCode,
  issuerPublicKey,
  isAdmin,
  memberTrustlineAuthorized,
  pendingTrustlines = [],
  isLoading = false,
  onBuiltXdr,
}: TrustlineApprovalPanelProps) {
  const [approvingKey, setApprovingKey] = useState<string | null>(null);
  const [approvedKeys, setApprovedKeys] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  if (isLoading) {
    return (
      <div className={styles.panel}>
        <LoadingSkeleton
          variant="rect"
          height={44}
          count={2}
          gap={8}
          label="Loading trustline status"
        />
      </div>
    );
  }

  if (!isAdmin) {
    if (memberTrustlineAuthorized === false) {
      return (
        <div className={styles.panel}>
          <div>
            <Badge variant="warning">Pending approval</Badge>
          </div>
          <Alert variant="info" title="Trustline pending approval">
            Your trustline for {assetCode} is waiting for a community admin to authorize it before
            you can send or receive tokens.
          </Alert>
        </div>
      );
    }
    return null;
  }

  const unapproved = pendingTrustlines.filter(
    (entry) => !entry.isAuthorized && !approvedKeys[entry.trustorPublicKey]
  );

  const handleApprove = async (trustorPublicKey: string) => {
    setApprovingKey(trustorPublicKey);
    setError(null);
    setSuccess(null);
    try {
      const res = await requestRaw<{ xdr: string }>('POST', '/api/v1/trustlines/build-flags', {
        auth: true,
        body: {
          ...(communityId && { communityId }),
          issuerPublicKey,
          trustorPublicKey,
          assetCode,
          authorized: true,
        },
      });
      await onBuiltXdr?.(res.data.xdr, trustorPublicKey);
      setApprovedKeys((prev) => ({ ...prev, [trustorPublicKey]: true }));
      setSuccess(`Approval prepared for ${trustorPublicKey}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not build trustline approval.');
    } finally {
      setApprovingKey(null);
    }
  };

  return (
    <section className={styles.panel} aria-label="Trustline approvals">
      <h2 className={styles.heading}>Pending {assetCode} trustline approvals</h2>

      {success && <Alert variant="success">{success}</Alert>}
      {error && (
        <Alert variant="error" title="Could not approve trustline">
          {error}
        </Alert>
      )}

      {unapproved.length === 0 ? (
        <p>No pending trustline approvals.</p>
      ) : (
        <ul className={styles.list}>
          {unapproved.map((entry) => (
            <li key={entry.trustorPublicKey} className={styles.row}>
              <div className={styles.meta}>
                <span className={styles.address}>{entry.trustorPublicKey}</span>
                <div>
                  <Badge variant="warning" size="sm">
                    Pending approval
                  </Badge>
                </div>
              </div>
              <Button
                size="sm"
                onClick={() => void handleApprove(entry.trustorPublicKey)}
                isLoading={approvingKey === entry.trustorPublicKey}
                loadingLabel="Approving…"
              >
                Approve trustline
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
