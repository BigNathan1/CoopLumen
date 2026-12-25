'use client';

import { useCommunity } from '@/hooks/useCommunities';
import { useTokenHolders } from '@/hooks/useTokens';
import { useTransactionVelocity } from '@/hooks/useTokenVelocity';
import { Alert } from '@/components/ui/Alert';
import { LoadingSkeleton } from '@/components/ui/LoadingSkeleton';
import { TransactionVelocityChart } from './TransactionVelocityChart';
import styles from './Analytics.module.css';

export interface TokenVelocityMetricsProps {
  communityId: string;
}

function formatAverage(value: number): string {
  return value.toLocaleString(undefined, { maximumFractionDigits: 1 });
}

/**
 * Token velocity for a community: transactions per day and unique holders.
 * Transactions come from the audit log (ledger transactions only); holders are
 * the accounts Horizon reports for the community's token.
 */
export function TokenVelocityMetrics({ communityId }: TokenVelocityMetricsProps) {
  const { data: community } = useCommunity(communityId);
  const velocity = useTransactionVelocity(communityId);
  const holders = useTokenHolders(community?.asset_code, community?.asset_issuer);

  if (velocity.isLoading) {
    return (
      <LoadingSkeleton
        variant="rect"
        height={120}
        count={2}
        gap={12}
        label="Loading token velocity"
      />
    );
  }
  if (velocity.error) {
    return (
      <Alert variant="error" title="Could not load token velocity">
        {velocity.error.message || 'Something went wrong. Try again in a moment.'}
      </Alert>
    );
  }
  if (!velocity.data) return null;

  const { days, total, averagePerDay, truncated } = velocity.data;
  const holderCount = holders.data
    ? holders.data.filter((holder) => Number(holder.balance) > 0).length
    : null;

  return (
    <div className={styles.stack}>
      <dl className={styles.tiles} aria-label="Velocity metrics">
        <div className={styles.tile}>
          <dt className={styles.tileLabel}>Transactions (last {days.length} days)</dt>
          <dd className={styles.tileValue}>
            {truncated ? `${total.toLocaleString()}+` : total.toLocaleString()}
          </dd>
        </div>
        <div className={styles.tile}>
          <dt className={styles.tileLabel}>Average per day</dt>
          <dd className={styles.tileValue}>{formatAverage(averagePerDay)}</dd>
        </div>
        <div className={styles.tile}>
          <dt className={styles.tileLabel}>Unique holders</dt>
          <dd className={styles.tileValue}>
            {holderCount !== null
              ? holderCount.toLocaleString()
              : holders.error
                ? 'Unavailable'
                : '…'}
          </dd>
        </div>
      </dl>
      <TransactionVelocityChart days={days} />
    </div>
  );
}
