'use client';

import Link from 'next/link';
import { useCommunity } from '@/hooks/useCommunities';
import { useCommunityAnalytics } from '@/hooks/useCommunityAnalytics';
import { Alert } from '@/components/ui/Alert';
import { LoadingSkeleton } from '@/components/ui/LoadingSkeleton';
import { LoanBreakdownChart } from './LoanBreakdownChart';
import { TokenVelocityMetrics } from './TokenVelocityMetrics';
import styles from './Analytics.module.css';

export interface AnalyticsDashboardProps {
  communityId: string;
}

function formatAmount(value: string, assetCode: string): string {
  const parsed = parseFloat(value);
  const text = Number.isFinite(parsed)
    ? parsed.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 7 })
    : value;
  return `${text} ${assetCode}`;
}

/** Body of `/communities/[id]/analytics`: loan totals and token velocity for a community. */
export function AnalyticsDashboard({ communityId }: AnalyticsDashboardProps) {
  const { data: community } = useCommunity(communityId);
  const { data: analytics, error, isLoading } = useCommunityAnalytics(communityId);
  const assetCode = community?.asset_code ?? '';

  return (
    <main className={styles.page}>
      <Link href="/dashboard" className={styles.back}>
        Back to dashboard
      </Link>

      <header className={styles.header}>
        <h1 className={styles.title}>Analytics</h1>
        {community?.name && <p className={styles.subtitle}>{community.name}</p>}
      </header>

      <section aria-labelledby="loan-analytics-heading" className={styles.section}>
        <h2 id="loan-analytics-heading" className={styles.sectionTitle}>
          Lending
        </h2>
        {isLoading ? (
          <LoadingSkeleton
            variant="rect"
            height={120}
            count={2}
            gap={12}
            label="Loading analytics"
          />
        ) : error ? (
          <Alert variant="error" title="Could not load analytics">
            {error.message || 'Something went wrong. Try again in a moment.'}
          </Alert>
        ) : analytics ? (
          <div className={styles.stack}>
            <dl className={styles.tiles} aria-label="Loan totals">
              <div className={styles.tile}>
                <dt className={styles.tileLabel}>Total disbursed</dt>
                <dd className={styles.tileValue}>
                  {formatAmount(analytics.total_disbursed, assetCode)}
                </dd>
              </div>
              <div className={styles.tile}>
                <dt className={styles.tileLabel}>Total repaid</dt>
                <dd className={styles.tileValue}>
                  {formatAmount(analytics.total_repaid, assetCode)}
                </dd>
              </div>
              <div className={styles.tile}>
                <dt className={styles.tileLabel}>Outstanding</dt>
                <dd className={styles.tileValue}>
                  {formatAmount(analytics.total_outstanding, assetCode)}
                </dd>
              </div>
              <div className={styles.tile}>
                <dt className={styles.tileLabel}>Repayment rate</dt>
                <dd className={styles.tileValue}>
                  {analytics.repayment_rate === null
                    ? 'No closed loans'
                    : `${(analytics.repayment_rate * 100).toFixed(1)}%`}
                </dd>
              </div>
            </dl>
            <LoanBreakdownChart analytics={analytics} />
          </div>
        ) : null}
      </section>

      <section aria-labelledby="velocity-heading" className={styles.section}>
        <h2 id="velocity-heading" className={styles.sectionTitle}>
          Token velocity
        </h2>
        <TokenVelocityMetrics communityId={communityId} />
      </section>
    </main>
  );
}
