'use client';

import { useState } from 'react';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { LoadingSkeleton } from '@/components/ui/LoadingSkeleton';
import { StellarAddress } from '@/components/ui/StellarAddress';
import type { Membership } from '@/hooks/useMemberships';
import { useAddTrustline, useTrustlines, type Trustline } from '@/hooks/useTrustlines';
import styles from './TrustlinesSection.module.css';

export interface TrustlinesSectionProps {
  /** Connected Stellar public key. */
  publicKey: string;
  /** Communities the connected wallet belongs to, used to detect missing trustlines. */
  memberships: Membership[] | undefined;
  /** Active Stellar network passphrase from Freighter, forwarded when signing. */
  networkPassphrase?: string | null;
  /** Disables enabling new trustlines when Freighter is on the wrong network. */
  networkMismatch?: boolean;
  /** Optional callback triggered after a new trustline is successfully submitted. */
  onTrustlineAdded?: () => void;
}

/** Formats a Stellar decimal string without rounding away fractional precision. */
function formatAmount(value: string): string {
  const parsed = Number.parseFloat(value);
  if (Number.isNaN(parsed)) return value;
  return parsed.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 7 });
}

function hasTrustlineFor(trustlines: Trustline[], membership: Membership): boolean {
  return trustlines.some(
    (line) =>
      line.asset_code === membership.assetCode && line.asset_issuer === membership.assetIssuer
  );
}

/**
 * Displays the member's established Stellar trustlines (with balance and limit),
 * explains what trustlines are and the 0.5 XLM reserve they lock, and offers a
 * one-click "Enable token" action for every community the member belongs to
 * whose token trustline is missing.
 */
export function TrustlinesSection({
  publicKey,
  memberships,
  networkPassphrase,
  networkMismatch = false,
  onTrustlineAdded,
}: TrustlinesSectionProps) {
  const {
    data: trustlines,
    isLoading: trustlinesLoading,
    error: trustlinesError,
    mutate: reloadTrustlines,
  } = useTrustlines(publicKey);
  const { addTrustline, error: actionError, clearError } = useAddTrustline();

  const [enablingId, setEnablingId] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const missingMemberships =
    !trustlinesLoading && !trustlinesError && trustlines !== undefined && memberships
      ? memberships.filter(
          (membership) =>
            Boolean(membership.assetIssuer) &&
            membership.assetIssuer !== publicKey &&
            !hasTrustlineFor(trustlines, membership)
        )
      : [];

  const handleEnable = async (membership: Membership) => {
    setEnablingId(membership.communityId);
    setSuccessMessage(null);
    clearError();

    try {
      await addTrustline({
        accountPublicKey: publicKey,
        assetCode: membership.assetCode,
        assetIssuer: membership.assetIssuer,
        networkPassphrase,
      });
      await reloadTrustlines();
      onTrustlineAdded?.();
      setSuccessMessage(
        `Enabled ${membership.assetCode} for ${membership.communityName}. You can now receive this token.`
      );
    } catch {
      // Error state is managed and exposed by `useAddTrustline`.
    } finally {
      setEnablingId(null);
    }
  };

  return (
    <Card className={styles.card}>
      <h2 className={styles.sectionTitle}>Trustlines</h2>

      <p className={styles.explainer}>
        A trustline lets your Stellar wallet receive and hold a community token. Each active
        trustline locks 0.5 XLM in your account reserve until it is removed.
      </p>

      {successMessage && <Alert variant="success">{successMessage}</Alert>}
      {actionError && <Alert variant="error">{actionError}</Alert>}

      {trustlinesLoading && (
        <div role="status" aria-live="polite">
          <LoadingSkeleton variant="text" count={2} label="Loading trustlines" />
        </div>
      )}

      {!trustlinesLoading && trustlinesError && (
        <p className={styles.error} role="alert">
          Could not load your trustlines.{' '}
          <Button variant="ghost" size="sm" onClick={() => void reloadTrustlines()}>
            Retry
          </Button>
        </p>
      )}

      {!trustlinesLoading && !trustlinesError && missingMemberships.length > 0 && (
        <div className={styles.subsection}>
          <h3 className={styles.subsectionTitle}>Missing community tokens</h3>
          <ul className={styles.list}>
            {missingMemberships.map((membership) => {
              const isEnablingThis = enablingId === membership.communityId;
              return (
                <li key={membership.communityId} className={styles.item}>
                  <div className={styles.itemMain}>
                    <span className={styles.assetCode}>{membership.assetCode}</span>
                    <span className={styles.meta}>{membership.communityName}</span>
                  </div>
                  <Button
                    size="sm"
                    onClick={() => void handleEnable(membership)}
                    isLoading={isEnablingThis}
                    disabled={enablingId !== null || networkMismatch}
                    loadingLabel={`Enabling ${membership.assetCode}`}
                    aria-label={`Enable token ${membership.assetCode} for ${membership.communityName}`}
                  >
                    Enable token
                  </Button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {!trustlinesLoading && !trustlinesError && (trustlines?.length ?? 0) === 0 && (
        <p className={styles.empty} role="status">
          No trustlines enabled yet.
        </p>
      )}

      {!trustlinesLoading && !trustlinesError && (trustlines?.length ?? 0) > 0 && (
        <div className={styles.subsection}>
          <h3 className={styles.subsectionTitle}>Active trustlines</h3>
          <ul className={styles.list}>
            {trustlines?.map((trustline) => {
              const code = trustline.asset_code ?? 'Unknown asset';
              return (
                <li
                  key={`${code}:${trustline.asset_issuer ?? trustline.asset_type}`}
                  className={styles.item}
                >
                  <div className={styles.itemMain}>
                    <span className={styles.assetCode}>{code}</span>
                    {trustline.asset_issuer && (
                      <span className={styles.meta}>
                        <StellarAddress address={trustline.asset_issuer} />
                      </span>
                    )}
                  </div>
                  <dl className={styles.metrics}>
                    <div className={styles.metric}>
                      <dt className={styles.metricLabel}>Balance</dt>
                      <dd className={styles.metricValue}>{formatAmount(trustline.balance)}</dd>
                    </div>
                    {trustline.limit !== undefined && (
                      <div className={styles.metric}>
                        <dt className={styles.metricLabel}>Limit</dt>
                        <dd className={styles.metricValue}>{formatAmount(trustline.limit)}</dd>
                      </div>
                    )}
                  </dl>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </Card>
  );
}
