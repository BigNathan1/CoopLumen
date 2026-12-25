'use client';

import Link from 'next/link';
import { useCommunity } from '@/hooks/useCommunities';
import { sortBalances, useTreasury } from '@/hooks/useTreasury';
import { Alert } from '@/components/ui/Alert';
import { Badge } from '@/components/ui/Badge';
import { LoadingSkeleton } from '@/components/ui/LoadingSkeleton';
import { StellarAddress } from '@/components/ui/StellarAddress';
import { TreasuryApprovals } from '@/components/multisig/TreasuryApprovals';
import { TreasurySignersManager } from './TreasurySignersManager';
import { Table } from '@/components/ui/Table';
import { useTranslation } from '@/hooks/useLocale';
import styles from './TreasuryOverview.module.css';

interface TreasuryOverviewProps {
  communityId: string;
}

type BalanceRow = {
  asset: string;
  native: boolean;
  issuer: string | null;
  balance: string;
};

function explorerNetwork(): 'testnet' | 'mainnet' {
  const configured = (process.env.NEXT_PUBLIC_STELLAR_NETWORK ?? 'TESTNET').toUpperCase();
  return configured === 'MAINNET' || configured === 'PUBLIC' ? 'mainnet' : 'testnet';
}

function formatBalance(value: string): string {
  const parsed = parseFloat(value);
  if (!Number.isFinite(parsed)) return value;
  return parsed.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 7 });
}

export function TreasuryOverview({ communityId }: TreasuryOverviewProps) {
  const { t } = useTranslation();
  const { data: treasury, error, isLoading } = useTreasury(communityId);
  const { data: community } = useCommunity(communityId);

  const rows: BalanceRow[] = sortBalances(treasury?.balances ?? []).map((b) => ({
    asset: b.asset_type === 'native' ? 'XLM' : (b.asset_code ?? 'Unknown asset'),
    native: b.asset_type === 'native',
    issuer: b.asset_issuer ?? null,
    balance: b.balance,
  }));

  return (
    <main className={styles.page}>
      <Link href="/dashboard" className={styles.back}>
        {t('treasury.backToDashboard')}
      </Link>

      <header className={styles.header}>
        <h1 className={styles.title}>{t('treasury.treasury')}</h1>
        {community?.name && <p className={styles.subtitle}>{community.name}</p>}
      </header>

      {isLoading ? (
        <LoadingSkeleton variant="rect" height={64} count={4} gap={12} label="Loading treasury" />
      ) : error ? (
        <Alert variant="error" title={t('treasury.couldNotLoadTreasury')}>
          {error.message || t('treasury.treasuryLoadFailed')}
        </Alert>
      ) : treasury ? (
        <>
          <section aria-labelledby="treasury-account-heading" className={styles.section}>
            <h2 id="treasury-account-heading" className={styles.sectionTitle}>
              {t('treasury.treasuryAccount')}
            </h2>
            <StellarAddress
              address={treasury.account}
              startLength={10}
              endLength={10}
              network={explorerNetwork()}
              className={styles.address}
            />
          </section>

          <section aria-labelledby="treasury-balances-heading" className={styles.section}>
            <div className={styles.sectionHeader}>
              <h2 id="treasury-balances-heading" className={styles.sectionTitle}>
                {t('treasury.balances')}
              </h2>
              {rows.length > 0 && (
                <p className={styles.count}>
                  {t(rows.length === 1 ? 'treasury.assetCountOne' : 'treasury.assetCountOther', {
                    count: rows.length,
                  })}
                </p>
              )}
            </div>
            <Table<BalanceRow>
              columns={[
                {
                  key: 'asset',
                  label: t('treasury.asset'),
                  render: (_value, row) => (
                    <div className={styles.assetCell}>
                      <span className={styles.asset}>
                        {row.asset}
                        {row.native && (
                          <Badge variant="info" size="sm">
                            {t('treasury.native')}
                          </Badge>
                        )}
                      </span>
                      {row.issuer ? (
                        <code className={styles.issuer} title={row.issuer}>
                          <span className="sr-only">{t('treasury.issuerLabel')}</span>
                          {`${row.issuer.slice(0, 6)}...${row.issuer.slice(-6)}`}
                        </code>
                      ) : (
                        <span className="sr-only">{t('treasury.noIssuerNativeAsset')}</span>
                      )}
                    </div>
                  ),
                },
                {
                  key: 'balance',
                  label: t('treasury.balance'),
                  className: styles.numeric,
                  headerClassName: styles.numericHeader,
                  render: (_value, row) => (
                    <span className={styles.amount}>{formatBalance(row.balance)}</span>
                  ),
                },
              ]}
              data={rows}
              ariaLabel={t('treasury.treasuryBalances')}
              emptyMessage={t('treasury.noAssetsYet')}
            />
          </section>

          <TreasurySignersManager communityId={communityId} accountPublicKey={treasury.account} />

          <TreasuryApprovals communityId={communityId} />
        </>
      ) : null}
    </main>
  );
}

export default TreasuryOverview;
