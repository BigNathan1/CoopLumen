'use client';

import { useEffect, useState } from 'react';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { LoadingSkeleton } from '@/components/ui/LoadingSkeleton';
import { requestRaw } from '@/lib/api';
import styles from './ClaimableBalances.module.css';

export interface ClaimableBalanceItem {
  id: string;
  assetCode: string;
  assetIssuer: string | null;
  amount: string;
  sponsor?: string;
}

export interface ClaimableBalancesProps {
  publicKey: string;
  /** Optional handler to sign/submit the built trustline+claim XDR via wallet. */
  onClaimXdr?: (xdr: string, item: ClaimableBalanceItem) => Promise<void> | void;
}

/** Lists pending claimable balances on the member's profile and lets them claim with trustline setup. */
export function ClaimableBalances({ publicKey, onClaimXdr }: ClaimableBalancesProps) {
  const [items, setItems] = useState<ClaimableBalanceItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [claimingId, setClaimingId] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    async function load() {
      setIsLoading(true);
      setError(null);
      try {
        const res = await requestRaw<ClaimableBalanceItem[]>(
          'GET',
          `/api/v1/balances/${encodeURIComponent(publicKey)}/claimable`
        );
        if (!active) return;
        setItems(res.data ?? []);
      } catch (err) {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Could not load claimable balances.');
      } finally {
        if (active) setIsLoading(false);
      }
    }

    if (publicKey) {
      void load();
    }

    return () => {
      active = false;
    };
  }, [publicKey]);

  const handleClaim = async (item: ClaimableBalanceItem) => {
    setClaimingId(item.id);
    setError(null);
    setSuccessMessage(null);
    try {
      const res = await requestRaw<{ xdr: string }>(
        'POST',
        '/api/v1/balances/claimable/build-claim',
        {
          body: {
            claimantPublicKey: publicKey,
            balanceId: item.id,
            assetCode: item.assetCode,
            assetIssuer: item.assetIssuer,
          },
        }
      );
      await onClaimXdr?.(res.data.xdr, item);
      setItems((prev) => prev.filter((entry) => entry.id !== item.id));
      setSuccessMessage(`Claim transaction ready for ${item.amount} ${item.assetCode}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not claim balance.');
    } finally {
      setClaimingId(null);
    }
  };

  return (
    <section className={styles.section} aria-label="Claimable balances">
      <h3 className={styles.heading}>Claimable balances</h3>

      {successMessage && <Alert variant="success">{successMessage}</Alert>}
      {error && (
        <Alert variant="error" title="Claimable balances error">
          {error}
        </Alert>
      )}

      {isLoading ? (
        <LoadingSkeleton variant="text" count={2} label="Loading claimable balances" />
      ) : items.length === 0 ? (
        <p className={styles.muted}>No claimable balances waiting to be claimed.</p>
      ) : (
        <ul className={styles.list}>
          {items.map((item) => (
            <li key={item.id} className={styles.item}>
              <span className={styles.amount}>
                {item.amount} {item.assetCode}
              </span>
              <Button
                size="sm"
                onClick={() => void handleClaim(item)}
                isLoading={claimingId === item.id}
                loadingLabel="Claiming…"
              >
                Claim
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
