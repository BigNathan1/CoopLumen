'use client';

import Link from 'next/link';
import { Alert } from '@/components/ui/Alert';
import { Badge, type BadgeVariant } from '@/components/ui/Badge';
import { CopyToClipboard } from '@/components/ui/CopyToClipboard';
import { LoadingSkeleton } from '@/components/ui/LoadingSkeleton';
import { useTransactionDetail } from '@/hooks/useTransactionDetail';
import styles from './TransactionDetail.module.css';

const STROOPS_PER_XLM = 10_000_000;

export interface TransactionDetailProps {
  hash: string;
}

function formatFee(feeCharged: string | undefined): string {
  if (!feeCharged) return 'Unavailable';
  const stroops = Number(feeCharged);
  if (!Number.isFinite(stroops)) return `${feeCharged} stroops`;
  const xlm = (stroops / STROOPS_PER_XLM).toFixed(7).replace(/0+$/, '').replace(/\.$/, '');
  return `${xlm} XLM (${feeCharged} stroops)`;
}

function formatTimestamp(value: string | undefined): string {
  if (!value) return 'Pending confirmation';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

function resolveStatus(
  isPending: boolean,
  successful: boolean | undefined
): { label: string; variant: BadgeVariant } {
  if (isPending) return { label: 'Pending', variant: 'warning' };
  if (successful === true) return { label: 'Confirmed', variant: 'success' };
  return { label: 'Failed', variant: 'error' };
}

/** In-app detail view for a single Stellar transaction and its CoopLumen context. */
export function TransactionDetail({ hash }: TransactionDetailProps) {
  const { transaction, decoded, related, isLoading, isNotFound, isPending, error, retry } =
    useTransactionDetail(hash);
  const configuredNetwork = (process.env.NEXT_PUBLIC_STELLAR_NETWORK ?? 'TESTNET').toUpperCase();
  const network =
    configuredNetwork === 'MAINNET' || configuredNetwork === 'PUBLIC' ? 'mainnet' : 'testnet';

  if (isLoading) {
    return (
      <div className={styles.container}>
        <LoadingSkeleton
          variant="rect"
          height={44}
          count={4}
          gap={12}
          label="Loading transaction"
        />
      </div>
    );
  }

  if (isNotFound) {
    return (
      <div className={styles.container}>
        <Alert variant="warning" title="Transaction not found">
          <p>
            No transaction with hash <code>{hash}</code> could be found on the Stellar network. It
            may still be propagating or the hash may be incorrect.
          </p>
          <div className={styles.actions}>
            <Link href="/communities" className={styles.link}>
              Back to communities
            </Link>
            <button type="button" onClick={retry} className={styles.retryButton}>
              Check again
            </button>
          </div>
        </Alert>
      </div>
    );
  }

  if (error || !transaction) {
    return (
      <div className={styles.container}>
        <Alert variant="error" title="Could not load transaction">
          <p>{error ?? 'An unexpected error occurred while loading this transaction.'}</p>
          <div className={styles.actions}>
            <button type="button" onClick={retry} className={styles.retryButton}>
              Retry
            </button>
          </div>
        </Alert>
      </div>
    );
  }

  const status = resolveStatus(isPending, transaction.successful);
  const memoValue =
    transaction.memo_type && transaction.memo_type !== 'none'
      ? (transaction.memo ?? '')
      : decoded?.memo.type && decoded.memo.type !== 'none'
        ? (decoded.memo.value ?? '')
        : '';
  const memoType =
    transaction.memo_type && transaction.memo_type !== 'none'
      ? transaction.memo_type
      : decoded?.memo.type && decoded.memo.type !== 'none'
        ? decoded.memo.type
        : 'none';
  const operations = decoded?.operations ?? [];
  const hasRelatedLinks = related.loans.length > 0 || related.proposals.length > 0;

  return (
    <div className={styles.container}>
      <div className={styles.header}>
        <div className={styles.titleGroup}>
          <h1 className={styles.title}>Transaction details</h1>
          <div className={styles.hashRow}>
            <code className={styles.hash}>{transaction.hash || hash}</code>
            <CopyToClipboard
              value={transaction.hash || hash}
              label="Copy hash"
              copiedLabel="Copied"
            />
          </div>
        </div>
        <Badge variant={status.variant}>{status.label}</Badge>
      </div>

      {isPending && (
        <Alert variant="info" title="Confirmation pending">
          This transaction has been seen by the network but has not yet finalized. Check back in a
          few seconds for final ledger details.
        </Alert>
      )}

      <section className={styles.section} aria-label="Summary">
        <h2 className={styles.sectionTitle}>Summary</h2>
        <dl className={styles.grid}>
          <div className={styles.field}>
            <dt className={styles.label}>Time</dt>
            <dd className={styles.value}>
              {transaction.created_at ? (
                <time dateTime={transaction.created_at}>
                  {formatTimestamp(transaction.created_at)}
                </time>
              ) : (
                'Pending confirmation'
              )}
            </dd>
          </div>
          <div className={styles.field}>
            <dt className={styles.label}>Fee</dt>
            <dd className={styles.value}>{formatFee(transaction.fee_charged ?? decoded?.fee)}</dd>
          </div>
          <div className={styles.field}>
            <dt className={styles.label}>Memo</dt>
            <dd className={styles.value}>
              {memoType === 'none' ? 'None' : `${memoValue || '(empty)'} (${memoType})`}
            </dd>
          </div>
          <div className={styles.field}>
            <dt className={styles.label}>Ledger</dt>
            <dd className={styles.value}>
              {transaction.ledger !== undefined ? String(transaction.ledger) : 'Pending'}
            </dd>
          </div>
          <div className={styles.field}>
            <dt className={styles.label}>Source account</dt>
            <dd className={styles.value}>
              <code>{transaction.source_account ?? decoded?.sourceAccount ?? 'Unavailable'}</code>
            </dd>
          </div>
          <div className={styles.field}>
            <dt className={styles.label}>Operations</dt>
            <dd className={styles.value}>
              {operations.length > 0
                ? String(operations.length)
                : String(transaction.operation_count ?? 0)}
            </dd>
          </div>
        </dl>
      </section>

      <section className={styles.section} aria-label="Decoded operations">
        <h2 className={styles.sectionTitle}>Decoded operations</h2>
        {operations.length > 0 ? (
          <ul className={styles.opList}>
            {operations.map((op) => (
              <li key={op.index} className={styles.opItem}>
                <span className={styles.opType}>
                  #{op.index + 1} · {op.type}
                </span>
                <span>{op.summary}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className={styles.muted}>
            Decoded operation details are not available for this transaction.
          </p>
        )}
      </section>

      {hasRelatedLinks && (
        <section className={styles.section} aria-label="Related activity">
          <h2 className={styles.sectionTitle}>Related CoopLumen records</h2>
          <ul className={styles.linkList}>
            {related.loans.map((loan) => (
              <li key={`loan-${loan.id}`}>
                {loan.communityId ? (
                  <Link href={`/communities/${loan.communityId}/loans`} className={styles.link}>
                    Loan {loan.id}
                  </Link>
                ) : (
                  <span>Loan {loan.id}</span>
                )}
              </li>
            ))}
            {related.proposals.map((proposal) => (
              <li key={`proposal-${proposal.id}`}>
                <Link
                  href={`/communities/${proposal.communityId}/governance`}
                  className={styles.link}
                >
                  Proposal: {proposal.title}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className={styles.actions}>
        <a
          href={`https://stellar.expert/explorer/${network}/tx/${encodeURIComponent(transaction.hash || hash)}`}
          target="_blank"
          rel="noopener noreferrer"
          className={styles.link}
        >
          View on Stellar Expert
        </a>
      </div>
    </div>
  );
}
