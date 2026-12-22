'use client';

import { useEffect, useMemo, useState } from 'react';
import { Alert } from '@/components/ui/Alert';
import { Badge } from '@/components/ui/Badge';
import { CopyToClipboard } from '@/components/ui/CopyToClipboard';
import { EmptyState } from '@/components/ui/EmptyState';
import { PaginationInner } from '@/components/ui/Pagination';
import { useCommunityMembers } from '@/hooks/useCommunityMembers';
import { useTokenHolders } from '@/hooks/useTokens';
import { compareDecimalStrings, formatAmount, truncateAddress } from '@/lib/format';
import styles from './TokenHolders.module.css';

export interface TokenHoldersProps {
  assetCode: string;
  issuer: string;
  communityId: string;
  pageSize?: number;
}

const DEFAULT_PAGE_SIZE = 10;

/**
 * Displays accounts holding a community token, sorted by balance descending,
 * paginated, with copyable truncated addresses and community member badges.
 */
export function TokenHolders({
  assetCode,
  issuer,
  communityId,
  pageSize = DEFAULT_PAGE_SIZE,
}: TokenHoldersProps) {
  const [page, setPage] = useState(1);
  const { data: holders, error, isLoading } = useTokenHolders(assetCode, issuer);
  const { data: members } = useCommunityMembers(communityId, { limit: 100 });

  const memberAddresses = useMemo(
    () => new Set((members ?? []).map((member) => member.stellar_address)),
    [members]
  );

  const sortedHolders = useMemo(() => {
    if (!holders) return [];
    return [...holders].sort((a, b) => compareDecimalStrings(b.balance, a.balance));
  }, [holders]);

  const totalPages = Math.max(1, Math.ceil(sortedHolders.length / pageSize));

  useEffect(() => {
    if (page > totalPages) {
      setPage(totalPages);
    }
  }, [page, totalPages]);

  if (isLoading) {
    return (
      <div className={styles.state} role="status" aria-live="polite">
        Loading holders…
      </div>
    );
  }

  if (error) {
    return (
      <Alert variant="error" title="Could not load holders">
        {error instanceof Error && error.message
          ? error.message
          : 'Unable to load token holders right now.'}
      </Alert>
    );
  }

  if (sortedHolders.length === 0) {
    return (
      <EmptyState title="No holders yet" message={`No accounts currently hold ${assetCode}.`} />
    );
  }

  const start = (page - 1) * pageSize;
  const visibleHolders = sortedHolders.slice(start, start + pageSize);

  return (
    <div className={styles.container}>
      <table className={styles.table}>
        <thead>
          <tr>
            <th scope="col">Account</th>
            <th scope="col" className={styles.balanceHeading}>
              Balance
            </th>
          </tr>
        </thead>
        <tbody>
          {visibleHolders.map((holder) => {
            const isMember = memberAddresses.has(holder.account);
            return (
              <tr key={holder.account}>
                <td className={styles.accountCell}>
                  <code className={styles.address} title={holder.account}>
                    {truncateAddress(holder.account)}
                  </code>
                  <CopyToClipboard
                    value={holder.account}
                    label="Copy address"
                    copiedLabel="Copied"
                    className={styles.copyButton}
                  />
                  {isMember && (
                    <Badge variant="info" size="sm">
                      Member
                    </Badge>
                  )}
                </td>
                <td className={styles.balanceCell}>
                  {formatAmount(holder.balance)} {assetCode}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      {totalPages > 1 && (
        <PaginationInner
          page={page}
          totalPages={totalPages}
          onPageChange={setPage}
          className={styles.pagination}
        />
      )}
    </div>
  );
}
