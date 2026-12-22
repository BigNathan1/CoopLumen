'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useAccountDetails } from '@/hooks/useAccountDetails';
import { useFreighterSign } from '@/hooks/useFreighterSign';
import { Alert } from '@/components/ui/Alert';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { LoadingSkeleton } from '@/components/ui/LoadingSkeleton';
import { StellarAddress } from '@/components/ui/StellarAddress';
import { api } from '@/lib/api';
import styles from './TreasurySignersManager.module.css';

export interface TreasurySignersManagerProps {
  communityId: string;
  accountPublicKey: string;
}

interface BuildSignerResponse {
  xdr: string;
  requiresMultisig: boolean;
  totalWeight: number;
}

export function TreasurySignersManager({
  communityId,
  accountPublicKey,
}: TreasurySignersManagerProps) {
  const {
    data: account,
    error: loadError,
    isLoading,
    mutate: refreshAccount,
  } = useAccountDetails(accountPublicKey);
  const { sign } = useFreighterSign();

  const [newSignerKey, setNewSignerKey] = useState('');
  const [newSignerWeight, setNewSignerWeight] = useState('1');
  const [lowThreshold, setLowThreshold] = useState('');
  const [medThreshold, setMedThreshold] = useState('');
  const [highThreshold, setHighThreshold] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{
    variant: 'success' | 'error';
    message: string;
  } | null>(null);

  useEffect(() => {
    if (!account) return;
    setLowThreshold(String(account.thresholds.low_threshold));
    setMedThreshold(String(account.thresholds.med_threshold));
    setHighThreshold(String(account.thresholds.high_threshold));
  }, [account]);

  const computeTotalWeight = (removeKey?: string, addWeight = 0): number => {
    const existing = (account?.signers ?? []).reduce(
      (sum, s) => sum + (s.key === removeKey ? 0 : s.weight),
      0
    );
    return existing + addWeight;
  };

  const submitUpdate = async (
    payload: {
      addSigners?: Array<{ publicKey: string; weight: number }>;
      removeSigners?: string[];
      thresholds?: { low?: number; med?: number; high?: number };
    },
    title: string
  ) => {
    setSubmitting(true);
    setFeedback(null);
    try {
      const built = await api.post<BuildSignerResponse>(
        `/api/v1/multisig/community/${communityId}/signers/build`,
        {
          accountPublicKey,
          ...payload,
        }
      );

      if (built.requiresMultisig) {
        await api.post(`/api/v1/multisig/community/${communityId}`, {
          action: 'signer_update',
          title,
          transaction_xdr: built.xdr,
          payload,
        });
        setFeedback({
          variant: 'success',
          message: 'Submitted signer update to multisig approvals.',
        });
      } else {
        // Single-signer treasury: the connected wallet must hold the treasury
        // key, so sign the update and submit it directly.
        const signedXdr = await sign(built.xdr);
        const { txHash } = await api.post<{ txHash: string }>('/api/v1/tokens/submit', {
          signedXdr,
        });
        await refreshAccount?.();
        setFeedback({
          variant: 'success',
          message: `Signer update submitted (transaction ${txHash.slice(0, 8)}…).`,
        });
      }
      setNewSignerKey('');
    } catch (err) {
      setFeedback({
        variant: 'error',
        message: err instanceof Error ? err.message : 'Failed to build signer update.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!account) return;

    const addWeight = newSignerKey.trim() ? Number.parseInt(newSignerWeight, 10) : 0;
    const low = Number.parseInt(lowThreshold, 10);
    const med = Number.parseInt(medThreshold, 10);
    const high = Number.parseInt(highThreshold, 10);
    const projectedWeight = computeTotalWeight(
      undefined,
      Number.isFinite(addWeight) ? addWeight : 0
    );

    if (
      projectedWeight === 0 ||
      low > projectedWeight ||
      med > projectedWeight ||
      high > projectedWeight
    ) {
      setFeedback({
        variant: 'error',
        message: `Thresholds cannot exceed total signer weight (${projectedWeight}). This change would lock the treasury account.`,
      });
      return;
    }

    const body: {
      addSigners?: Array<{ publicKey: string; weight: number }>;
      thresholds?: { low?: number; med?: number; high?: number };
    } = {};

    if (newSignerKey.trim()) {
      body.addSigners = [{ publicKey: newSignerKey.trim(), weight: addWeight }];
    }
    if (
      low !== account.thresholds.low_threshold ||
      med !== account.thresholds.med_threshold ||
      high !== account.thresholds.high_threshold
    ) {
      body.thresholds = { low, med, high };
    }

    if (!body.addSigners && !body.thresholds) {
      setFeedback({ variant: 'error', message: 'Enter a signer or change a threshold first.' });
      return;
    }

    await submitUpdate(body, 'Update treasury signers and thresholds');
  };

  const handleRemove = async (key: string) => {
    if (!account) return;
    const remainingWeight = computeTotalWeight(key);
    const maxThreshold = Math.max(
      account.thresholds.low_threshold,
      account.thresholds.med_threshold,
      account.thresholds.high_threshold
    );

    if (remainingWeight === 0 || maxThreshold > remainingWeight) {
      setFeedback({
        variant: 'error',
        message: `Removing this signer would leave weight ${remainingWeight}, below threshold ${maxThreshold}, and lock the treasury account.`,
      });
      return;
    }

    await submitUpdate({ removeSigners: [key] }, `Remove treasury signer ${key.slice(0, 6)}…`);
  };

  return (
    <section aria-labelledby="treasury-signers-heading" className={styles.section}>
      <h2 id="treasury-signers-heading" className={styles.sectionTitle}>
        Signers &amp; thresholds
      </h2>

      {isLoading && (
        <LoadingSkeleton variant="rect" height={40} count={2} gap={8} label="Loading signers" />
      )}

      {!isLoading && loadError && (
        <Alert variant="error" title="Could not load signers">
          {loadError.message || 'Unable to fetch account signers.'}
        </Alert>
      )}

      {!isLoading && !loadError && account && (
        <>
          <div className={styles.thresholdsRow}>
            <span>Low: {account.thresholds.low_threshold}</span>
            <span>Medium: {account.thresholds.med_threshold}</span>
            <span>High: {account.thresholds.high_threshold}</span>
          </div>

          <ul className={styles.signersList}>
            {account.signers.map((signer) => {
              const isMaster = signer.key === accountPublicKey;
              return (
                <li key={signer.key} className={styles.signerRow}>
                  <div className={styles.signerMeta}>
                    <StellarAddress address={signer.key} startLength={6} endLength={6} />
                    <Badge variant="neutral" size="sm">
                      Weight {signer.weight}
                    </Badge>
                    {isMaster && (
                      <Badge variant="info" size="sm">
                        Master
                      </Badge>
                    )}
                  </div>
                  {!isMaster && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={submitting}
                      onClick={() => void handleRemove(signer.key)}
                    >
                      Remove
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>

          {feedback && <Alert variant={feedback.variant}>{feedback.message}</Alert>}

          <form onSubmit={(e) => void handleSubmit(e)} className={styles.form}>
            <div className={styles.field}>
              <label htmlFor="new-signer-key" className={styles.label}>
                Add signer public key
              </label>
              <input
                id="new-signer-key"
                type="text"
                value={newSignerKey}
                onChange={(e) => setNewSignerKey(e.target.value)}
                placeholder="G..."
                className={styles.input}
              />
            </div>

            <div className={styles.grid}>
              <div className={styles.field}>
                <label htmlFor="new-signer-weight" className={styles.label}>
                  Weight
                </label>
                <input
                  id="new-signer-weight"
                  type="number"
                  min={1}
                  max={255}
                  value={newSignerWeight}
                  onChange={(e) => setNewSignerWeight(e.target.value)}
                  className={styles.input}
                />
              </div>
              <div className={styles.field}>
                <label htmlFor="threshold-low" className={styles.label}>
                  Low threshold
                </label>
                <input
                  id="threshold-low"
                  type="number"
                  min={0}
                  max={255}
                  value={lowThreshold}
                  onChange={(e) => setLowThreshold(e.target.value)}
                  className={styles.input}
                />
              </div>
              <div className={styles.field}>
                <label htmlFor="threshold-med" className={styles.label}>
                  Medium threshold
                </label>
                <input
                  id="threshold-med"
                  type="number"
                  min={0}
                  max={255}
                  value={medThreshold}
                  onChange={(e) => setMedThreshold(e.target.value)}
                  className={styles.input}
                />
              </div>
              <div className={styles.field}>
                <label htmlFor="threshold-high" className={styles.label}>
                  High threshold
                </label>
                <input
                  id="threshold-high"
                  type="number"
                  min={0}
                  max={255}
                  value={highThreshold}
                  onChange={(e) => setHighThreshold(e.target.value)}
                  className={styles.input}
                />
              </div>
            </div>

            <div className={styles.actions}>
              <Button type="submit" variant="primary" size="sm" isLoading={submitting}>
                Propose signer update
              </Button>
            </div>
          </form>
        </>
      )}
    </section>
  );
}
