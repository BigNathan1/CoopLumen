'use client';

import { useState } from 'react';
import { useTranslation } from '@/hooks/useLocale';
import { useTokenSupply, type Token } from '@/hooks/useTokens';
import { truncateAddress } from '@/lib/format';
import { sanitizeUserText } from '@/lib/sanitize';
import { TokenHolders } from './TokenHolders';
import { TokenOrderBook } from './TokenOrderBook';
import styles from './TokenCard.module.css';

interface Props {
  token: Token;
}

function formatSupply(value: string, decimals: number | null): string {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(value.trim());
  if (!match) return value;
  const [, whole, fraction = ''] = match;
  const places = decimals ?? 7;
  const scale = BigInt(10) ** BigInt(places);
  let units = BigInt(whole + fraction.slice(0, places).padEnd(places, '0'));
  if ((fraction[places] ?? '0') >= '5') units += BigInt(1);

  const grouped = (units / scale).toLocaleString();
  const shown = (units % scale).toString().padStart(places, '0').replace(/0+$/, '');
  const separator = (1.5).toLocaleString().charAt(1);
  return shown ? `${grouped}${separator}${shown}` : grouped;
}

export function TokenCard({ token }: Props) {
  const [showHolders, setShowHolders] = useState(false);
  const {
    data: circulatingSupply,
    error: supplyError,
    isLoading: isSupplyLoading,
  } = useTokenSupply(token.asset_code, token.asset_issuer);
  const { t } = useTranslation();

  return (
    <article className={styles.card}>
      <div className={styles.header}>
        <span className={styles.code}>{token.asset_code}</span>
        {token.name && <span className={styles.name}>{sanitizeUserText(token.name)}</span>}
      </div>

      {token.description && (
        <p className={styles.description}>{sanitizeUserText(token.description)}</p>
      )}

      <div className={styles.supply}>
        <span className={styles.supplyValue}>
          {formatSupply(token.total_supply, token.decimals)}
        </span>
        <span className={styles.supplyLabel}>{t('tokens.totalSupply')}</span>
      </div>

      <div className={styles.circulating}>
        {isSupplyLoading ? (
          <span className={styles.circulatingState} role="status" aria-live="polite">
            Loading circulating supply…
          </span>
        ) : supplyError ? (
          <span className={styles.circulatingError} role="alert">
            Circulating supply unavailable
          </span>
        ) : circulatingSupply ? (
          <>
            <span className={styles.circulatingValue}>
              {formatSupply(circulatingSupply.supply, token.decimals)}
            </span>
            <span className={styles.supplyLabel}>circulating supply</span>
          </>
        ) : null}
      </div>

      <dl className={styles.meta}>
        <div className={styles.metaRow}>
          <dt>{t('tokens.issuerLabel')}</dt>
          <dd title={token.asset_issuer}>{truncateAddress(token.asset_issuer, 4, 4)}</dd>
        </div>
        <div className={styles.metaRow}>
          <dt>{t('tokens.distributorLabel')}</dt>
          <dd title={token.distributor_address}>
            {truncateAddress(token.distributor_address, 4, 4)}
          </dd>
        </div>
      </dl>

      <div className={styles.holdersSection}>
        <button
          type="button"
          className={styles.holdersToggle}
          aria-expanded={showHolders}
          onClick={() => setShowHolders((prev) => !prev)}
        >
          {showHolders ? 'Hide holders' : 'View holders'}
        </button>

        {showHolders && (
          <TokenHolders
            assetCode={token.asset_code}
            issuer={token.asset_issuer}
            communityId={token.community_id}
          />
        )}
      </div>
      <TokenOrderBook assetCode={token.asset_code} issuer={token.asset_issuer} />
    </article>
  );
}
