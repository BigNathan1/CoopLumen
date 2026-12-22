'use client';

import { useOrderBook } from '@/hooks/useOrderBook';
import { Alert } from '@/components/ui/Alert';
import { EmptyState } from '@/components/ui/EmptyState';
import { LoadingSkeleton } from '@/components/ui/LoadingSkeleton';
import styles from './TokenOrderBook.module.css';

export interface TokenOrderBookProps {
  assetCode: string;
  issuer: string;
}

export function TokenOrderBook({ assetCode, issuer }: TokenOrderBookProps) {
  const { data, error, isLoading } = useOrderBook(assetCode, issuer);

  return (
    <section aria-label={`${assetCode}/XLM order book`} className={styles.panel}>
      <div className={styles.header}>
        <h3 className={styles.title}>{assetCode} / XLM Market</h3>
      </div>

      {isLoading && (
        <LoadingSkeleton variant="rect" height={48} count={2} gap={8} label="Loading order book" />
      )}

      {!isLoading && error && (
        <Alert variant="error" title="Could not load order book">
          {error instanceof Error ? error.message : 'Market data is temporarily unavailable.'}
        </Alert>
      )}

      {!isLoading && !error && data && (
        <>
          {data.bids.length === 0 && data.asks.length === 0 && !data.lastTrade ? (
            <EmptyState
              title="No open orders"
              message={`There are no active ${assetCode}/XLM offers or trades yet.`}
            />
          ) : (
            <>
              <div className={styles.summaryGrid}>
                <div className={styles.stat}>
                  <span className={styles.statLabel}>Best bid</span>
                  <span className={styles.statValue}>{data.bestBid ?? '—'}</span>
                </div>
                <div className={styles.stat}>
                  <span className={styles.statLabel}>Best ask</span>
                  <span className={styles.statValue}>{data.bestAsk ?? '—'}</span>
                </div>
                <div className={styles.stat}>
                  <span className={styles.statLabel}>Spread</span>
                  <span className={styles.statValue}>{data.spread ?? '—'}</span>
                </div>
                <div className={styles.stat}>
                  <span className={styles.statLabel}>Last trade</span>
                  <span className={styles.statValue}>{data.lastTrade?.price ?? '—'}</span>
                </div>
              </div>

              <div className={styles.sides}>
                <div>
                  <h4 className={styles.sideTitle}>Bids (top 5)</h4>
                  <ul className={styles.levels} aria-label="Bids">
                    {data.bids.slice(0, 5).map((level, idx) => (
                      <li key={`bid-${idx}`} className={styles.level}>
                        <span className={styles.bidPrice}>{level.price}</span>
                        <span>{level.amount}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <div>
                  <h4 className={styles.sideTitle}>Asks (top 5)</h4>
                  <ul className={styles.levels} aria-label="Asks">
                    {data.asks.slice(0, 5).map((level, idx) => (
                      <li key={`ask-${idx}`} className={styles.level}>
                        <span className={styles.askPrice}>{level.price}</span>
                        <span>{level.amount}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}
