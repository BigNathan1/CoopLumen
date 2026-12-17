'use client';

import { useState } from 'react';
import { Alert } from '@/components/ui/Alert';
import { Badge, type BadgeVariant } from '@/components/ui/Badge';
import { EmptyState } from '@/components/ui/EmptyState';
import { LoadingSkeleton } from '@/components/ui/LoadingSkeleton';
import { ProgressBar } from '@/components/ui/ProgressBar';
import { useWallet } from '@/hooks/useWallet';
import { useMemberships } from '@/hooks/useMemberships';
import {
  useMultiSig,
  useMultiSigRequest,
  type MultiSigRequest,
  type MultiSigStatus,
} from '@/hooks/useMultiSig';
import { sanitizeUserText } from '@/lib/sanitize';
import { MultiSigProposalDetail } from './MultiSigProposalDetail';
import styles from './TreasuryApprovals.module.css';

/** Roles the API accepts as treasury co-signers. */
const SIGNER_ROLES = new Set(['admin', 'treasurer']);

const FILTERS: Array<{ key: MultiSigStatus | 'all'; label: string }> = [
  { key: 'pending', label: 'Awaiting signatures' },
  { key: 'approved', label: 'Ready to execute' },
  { key: 'executed', label: 'Executed' },
  { key: 'all', label: 'All' },
];

const STATUS_VARIANT: Record<string, BadgeVariant> = {
  pending: 'warning',
  approved: 'info',
  executed: 'success',
  rejected: 'error',
  expired: 'neutral',
  cancelled: 'neutral',
};

export interface TreasuryApprovalsProps {
  communityId: string;
}

/**
 * Treasury requests awaiting co-signer action, with the selected request's
 * detail. Admins and treasurers approve by signing the stored transaction in
 * Freighter, reject, and execute once the threshold is met; everyone else
 * can follow along read-only.
 */
export function TreasuryApprovals({ communityId }: TreasuryApprovalsProps) {
  const [filter, setFilter] = useState<MultiSigStatus | 'all'>('pending');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const { publicKey, connected, networkMismatch, expectedNetwork } = useWallet();
  const { data: memberships } = useMemberships(connected ? publicKey : null);
  const role = memberships?.find((m) => m.communityId === communityId)?.role;
  const isSigner = Boolean(connected && role && SIGNER_ROLES.has(role));

  const list = useMultiSig(communityId, filter === 'all' ? {} : { status: filter });
  const detail = useMultiSigRequest(selectedId);

  const refresh = async () => {
    await Promise.all([list.mutate(), detail.mutate()]);
  };

  // A signature made on the wrong network is for a different transaction
  // hash, so the API would reject it; block signing and say why instead.
  const actions =
    isSigner && !networkMismatch
      ? {
          onApprove: async (signedXdr?: string) => {
            await list.approveRequest(selectedId!, signedXdr);
            await refresh();
          },
          onReject: async (reason?: string) => {
            await list.rejectRequest(selectedId!, reason);
            await refresh();
          },
          onExecute: async (txHash?: string) => {
            await list.executeRequest(selectedId!, txHash);
            await refresh();
          },
        }
      : {};

  return (
    <section aria-labelledby="treasury-approvals-heading" className={styles.section}>
      <div className={styles.header}>
        <h2 id="treasury-approvals-heading" className={styles.title}>
          Treasury approvals
        </h2>
        <div role="group" aria-label="Filter requests" className={styles.filters}>
          {FILTERS.map((f) => (
            <button
              key={f.key}
              type="button"
              aria-pressed={filter === f.key}
              className={filter === f.key ? styles.filterActive : styles.filter}
              onClick={() => {
                setFilter(f.key);
                setSelectedId(null);
              }}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {isSigner && networkMismatch && (
        <Alert variant="warning" title="Wrong network">
          Switch Freighter to {expectedNetwork} to sign treasury requests.
        </Alert>
      )}

      {!isSigner && (
        <p className={styles.notice}>
          {connected
            ? 'Only community admins and treasurers can sign treasury requests.'
            : 'Connect your wallet to sign treasury requests.'}
        </p>
      )}

      {list.error ? (
        <Alert variant="error" title="Could not load treasury requests">
          {list.error.message || 'Something went wrong. Try again in a moment.'}
        </Alert>
      ) : list.isLoading ? (
        <LoadingSkeleton variant="rect" height={56} count={3} gap={8} label="Loading requests" />
      ) : list.requests.length === 0 ? (
        <EmptyState title="No requests here" message="Treasury requests will appear here." />
      ) : (
        <ul className={styles.list}>
          {list.requests.map((r: MultiSigRequest) => (
            <li key={r.id}>
              <button
                type="button"
                className={r.id === selectedId ? styles.itemSelected : styles.item}
                aria-current={r.id === selectedId ? 'true' : undefined}
                onClick={() => setSelectedId(r.id === selectedId ? null : r.id)}
              >
                <span className={styles.itemTitle}>{sanitizeUserText(r.title)}</span>
                <Badge variant={STATUS_VARIANT[r.status] ?? 'neutral'} size="sm">
                  {r.status}
                </Badge>
                <span className={styles.itemProgress}>
                  <ProgressBar
                    label={`Signatures for ${r.title}`}
                    hideLabel
                    value={r.current_signatures}
                    max={r.required_signatures}
                    showValue
                    valueFormatter={(val, max) => `${val} of ${max}`}
                  />
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {selectedId &&
        (detail.error ? (
          <Alert variant="error" title="Could not load this request">
            {detail.error.message || 'Try again in a moment.'}
          </Alert>
        ) : detail.request ? (
          <MultiSigProposalDetail
            request={detail.request}
            userAddress={publicKey ?? undefined}
            className={styles.detail}
            {...actions}
          />
        ) : (
          <LoadingSkeleton variant="rect" height={160} label="Loading request" />
        ))}
    </section>
  );
}
