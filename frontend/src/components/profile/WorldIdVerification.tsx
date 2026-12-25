'use client';

import { useState } from 'react';
import {
  IDKitWidget,
  VerificationLevel,
  type IErrorState,
  type ISuccessResult,
} from '@worldcoin/idkit';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { LoadingSkeleton } from '@/components/ui/LoadingSkeleton';
import type { KycStatusResult } from '@/hooks/useKycStatus';
import { isApiError, verifyWorldId, type WorldIdVerificationResult } from '@/lib/api';
import { getWorldIdConfig } from '@/lib/env';
import styles from './WorldIdVerification.module.css';

const LEVEL_LABEL: Record<string, string> = {
  orb: 'Orb',
  device: 'Device',
};

function formatVerificationLevel(level: string): string {
  return LEVEL_LABEL[level.toLowerCase()] ?? level;
}

function formatDate(value: string): string {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleDateString();
}

export interface WorldIdVerificationProps {
  /** Connected Stellar public key, bound as the proof signal to prevent replay. */
  address: string;
  /** Current World ID verification status from `GET /api/v1/kyc/status/:address`. */
  worldId: KycStatusResult['worldId'] | null | undefined;
  /** True while the initial KYC/World ID status lookup is in flight. */
  isStatusLoading?: boolean;
  /** Called after the backend accepts a proof so callers can revalidate status. */
  onVerified?: (result: WorldIdVerificationResult) => void | Promise<void>;
}

/**
 * Proof-of-personhood verification card backed by World ID's official IDKit widget.
 *
 * Feature-flagged off (renders nothing) when `NEXT_PUBLIC_WORLD_ID_APP_ID` or
 * `NEXT_PUBLIC_WORLD_ID_ACTION` is unset. Once verified, displays the member's
 * verification level (e.g. Orb or Device) and timestamp.
 */
export function WorldIdVerification({
  address,
  worldId,
  isStatusLoading = false,
  onVerified,
}: WorldIdVerificationProps) {
  const config = getWorldIdConfig();
  const [isVerifying, setIsVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [verifiedResult, setVerifiedResult] = useState<WorldIdVerificationResult | null>(null);

  if (!config) {
    return null;
  }

  const activeResult = verifiedResult?.address === address ? verifiedResult : null;
  const isVerified = Boolean(activeResult?.verified || worldId?.verified);
  const verificationLevel = activeResult?.verificationLevel ?? worldId?.verificationLevel ?? null;
  const verifiedAt = activeResult?.verifiedAt ?? worldId?.verifiedAt ?? null;

  const handleVerify = async (proofResult: ISuccessResult): Promise<void> => {
    setIsVerifying(true);
    setError(null);

    try {
      const response = await verifyWorldId({
        app_id: config.appId,
        action: config.action,
        signal: address,
        proof: proofResult.proof,
        merkle_root: proofResult.merkle_root,
        nullifier_hash: proofResult.nullifier_hash,
        verification_level: proofResult.verification_level,
      });

      setVerifiedResult(response);
      await onVerified?.(response);
    } catch (err) {
      const message = isApiError(err)
        ? err.message
        : err instanceof Error
          ? err.message
          : 'Failed to verify World ID proof. Please try again.';
      setError(message);
      throw err;
    } finally {
      setIsVerifying(false);
    }
  };

  const handleSuccess = (): void => {
    setError(null);
  };

  const handleError = (errorState: IErrorState): void => {
    setError(errorState.message || 'World ID verification could not be completed.');
  };

  return (
    <Card className={styles.card}>
      <h2 className={styles.sectionTitle}>World ID</h2>

      {isStatusLoading && !isVerified ? (
        <div role="status" aria-live="polite">
          <LoadingSkeleton variant="text" count={2} label="Loading World ID status" />
        </div>
      ) : isVerified ? (
        <dl className={styles.details}>
          <div className={styles.detail}>
            <dt className={styles.detailLabel}>Status</dt>
            <dd className={styles.detailValue}>
              <Badge variant="success" size="sm" dot srLabel="World ID status:">
                World ID verified
              </Badge>
            </dd>
          </div>

          {verificationLevel && (
            <div className={styles.detail}>
              <dt className={styles.detailLabel}>Verification level</dt>
              <dd className={styles.detailValue}>
                <Badge variant="info" size="sm" srLabel="Verification level:">
                  {formatVerificationLevel(verificationLevel)}
                </Badge>
              </dd>
            </div>
          )}

          {verifiedAt && (
            <div className={styles.detail}>
              <dt className={styles.detailLabel}>Verified on</dt>
              <dd className={styles.detailValue}>{formatDate(verifiedAt)}</dd>
            </div>
          )}
        </dl>
      ) : (
        <>
          <p className={styles.description}>
            Verify your unique personhood with World ID as an alternative to document KYC.
          </p>

          {error && (
            <p className={styles.error} role="alert">
              {error}
            </p>
          )}

          <IDKitWidget
            app_id={config.appId}
            action={config.action}
            signal={address}
            verification_level={VerificationLevel.Device}
            handleVerify={handleVerify}
            onSuccess={handleSuccess}
            onError={handleError}
          >
            {({ open }) => (
              <div className={styles.actions}>
                <Button
                  onClick={() => {
                    setError(null);
                    open();
                  }}
                  isLoading={isVerifying}
                  loadingLabel="Verifying World ID proof"
                  disabled={isVerifying}
                >
                  {isVerifying ? 'Verifying…' : 'Verify with World ID'}
                </Button>
              </div>
            )}
          </IDKitWidget>
        </>
      )}
    </Card>
  );
}
