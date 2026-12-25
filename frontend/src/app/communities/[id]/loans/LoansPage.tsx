'use client';

import Link from 'next/link';
import { useState, useId, useRef, FormEvent, ChangeEvent } from 'react';
import { useCommunity } from '@/hooks/useCommunities';
import { useLoans, type Loan, type LoanStatus } from '@/hooks/useLoans';
import { useWallet } from '@/hooks/useWallet';
import { Alert } from '@/components/ui/Alert';
import { Badge, type BadgeVariant } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { LoadingSkeleton } from '@/components/ui/LoadingSkeleton';
import { EmptyState } from '@/components/ui/EmptyState';
import { Table, type TableColumn } from '@/components/ui/Table';
import { Modal } from '@/components/ui/Modal';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Spinner } from '@/components/ui/Spinner';
import { api, isApiError, createIdempotencyKey } from '@/lib/api';
import { formatAmount, truncateAddress } from '@/lib/format';
import { MemberName } from '@/components/ui/MemberName';
import styles from './LoansPage.module.css';

/** The table component needs an index signature that the Loan interface does not declare. */
type LoanRow = Loan & Record<string, unknown>;

type ConfirmAction = { type: 'disburse' | 'default' | 'cancel'; loan: Loan };

const STATUS_META: Record<LoanStatus, { label: string; variant: BadgeVariant }> = {
  pending: { label: 'Pending', variant: 'warning' },
  active: { label: 'Active', variant: 'info' },
  repaid: { label: 'Repaid', variant: 'success' },
  defaulted: { label: 'Defaulted', variant: 'error' },
  cancelled: { label: 'Cancelled', variant: 'neutral' },
};

/**
 * Client component that fetches and renders the community loans view.
 *
 * Separated from the page shell so unit tests can render it directly without
 * mocking Next.js `params` resolution.
 *
 * Accessibility:
 * - Single `<h1>` from the page shell; loans section carries `<h2>`.
 * - `<main>` landmark with an accessible name (delegated to page shell).
 * - Request loan form fields are labelled with visible `<label>` elements.
 * - Validation messages use `role="alert"`.
 * - Loading states use `role="status"` (Spinner / LoadingSkeleton).
 * - Action buttons carry `aria-label` naming the specific loan.
 * - Confirm dialogs are modal and focus-trapped (Modal).
 */
export function LoansPage({ communityId }: { communityId: string }) {
  const {
    data: community,
    error: communityError,
    isLoading: communityLoading,
  } = useCommunity(communityId);
  const {
    data: loans,
    error: loansError,
    isLoading: loansLoading,
    mutate: refreshLoans,
  } = useLoans({
    communityId,
    limit: 20,
  });
  const { publicKey } = useWallet();

  const [isRequestOpen, setIsRequestOpen] = useState(false);
  const [requestAmount, setRequestAmount] = useState('');
  const [requestPurpose, setRequestPurpose] = useState('');
  const [requestInterestRate, setRequestInterestRate] = useState(0);
  const [requestDueAt, setRequestDueAt] = useState('');
  const [requestError, setRequestError] = useState<string | null>(null);
  const [requestSubmitting, setRequestSubmitting] = useState(false);

  const [repayLoan, setRepayLoan] = useState<Loan | null>(null);
  const [repayAmount, setRepayAmount] = useState('');
  const [repayError, setRepayError] = useState<string | null>(null);

  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  // Idempotency-Keys for the repayment and disbursement being attempted (#1086),
  // declared with the other hooks so they run before the early returns below.
  const repayKeyRef = useRef<{ loanId: string; amount: string; key: string } | null>(null);
  const actionKeyRef = useRef<{ id: string; key: string } | null>(null);

  const amountInputId = useId();
  const purposeInputId = useId();
  const interestRateInputId = useId();
  const dueAtInputId = useId();
  const repayAmountInputId = useId();

  if (communityLoading) {
    return (
      <main className={styles.page} aria-label="Community loans">
        <div className={styles.inner}>
          <div className={styles.centred}>
            <Spinner size="lg" label="Loading community…" />
          </div>
        </div>
      </main>
    );
  }

  if (communityError || !community) {
    return (
      <main className={styles.page} aria-label="Community loans">
        <div className={styles.inner}>
          <Link href="/communities" className={styles.backLink}>
            <span className={styles.backArrow} aria-hidden="true" />
            Back to communities
          </Link>
          <div className={styles.errorWrap}>
            <Alert variant="error" title="Community not found">
              {communityError
                ? communityError.message
                : 'This community does not exist or could not be loaded.'}
            </Alert>
          </div>
        </div>
      </main>
    );
  }

  // Determine user role in this community (from wallet)
  const isMember = Boolean(publicKey);

  const columns: TableColumn<LoanRow>[] = [
    {
      key: 'borrower_address',
      label: 'Borrower',
      render: (_value, row) => (
        <span className={styles.addressCell}>
          <MemberName
            address={row.borrower_address}
            name={row.borrower_name as string | null | undefined}
            startLength={6}
            endLength={4}
          />
        </span>
      ),
    },
    {
      key: 'amount',
      label: 'Amount',
      className: styles.numeric,
      headerClassName: styles.numericHeader,
      render: (_value, row) => (
        <span className={styles.amount}>
          {formatAmount(row.amount)} {row.asset_code}
        </span>
      ),
    },
    {
      key: 'total_due',
      label: 'Total Due',
      className: styles.numeric,
      headerClassName: styles.numericHeader,
      render: (_value, row) => (
        <span className={styles.amount}>
          {formatAmount(row.total_due)} {row.asset_code}
        </span>
      ),
    },
    {
      key: 'outstanding',
      label: 'Outstanding',
      className: styles.numeric,
      headerClassName: styles.numericHeader,
      render: (_value, row) => (
        <span className={styles.outstanding}>
          {formatAmount(row.outstanding)} {row.asset_code}
        </span>
      ),
    },
    {
      key: 'interest_rate',
      label: 'Interest',
      className: styles.numeric,
      headerClassName: styles.numericHeader,
      render: (_value, row) => (
        <span className={styles.interest}>{parseFloat(row.interest_rate).toFixed(2)}%</span>
      ),
    },
    {
      key: 'status',
      label: 'Status',
      render: (_value, row) => {
        const { label, variant } = STATUS_META[row.status];
        return (
          <Badge variant={variant} size="sm">
            {label}
          </Badge>
        );
      },
    },
    {
      key: 'due_at',
      label: 'Due',
      render: (_value, row) =>
        row.due_at ? (
          <time className={styles.date} dateTime={row.due_at}>
            {new Date(row.due_at).toLocaleDateString(undefined, {
              year: 'numeric',
              month: 'short',
              day: 'numeric',
              timeZone: 'UTC',
            })}
          </time>
        ) : (
          <span className={styles.muted}>—</span>
        ),
    },
    {
      key: 'actions',
      label: 'Actions',
      render: (_value, row) => (
        <LoanActions
          loan={row}
          publicKey={publicKey}
          onRepay={setRepayLoan}
          onConfirm={setConfirmAction}
        />
      ),
    },
  ];

  const handleRequestLoan = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setRequestError(null);

    if (!publicKey) {
      setRequestError('Please connect your wallet first.');
      return;
    }

    const amount = requestAmount.trim();
    const purpose = requestPurpose.trim();
    const dueAt = requestDueAt;
    const interestRate = requestInterestRate;

    if (!amount || parseFloat(amount) <= 0) {
      setRequestError('Enter a valid amount greater than 0.');
      return;
    }

    if (!dueAt) {
      setRequestError('Select a due date.');
      return;
    }

    if (new Date(dueAt) <= new Date()) {
      setRequestError('Due date must be in the future.');
      return;
    }

    setRequestSubmitting(true);

    try {
      try {
        await api.post<Loan>('/api/v1/loans/request', {
          communityId,
          amount,
          purpose: purpose || undefined,
          dueAt,
          interestRate: interestRate > 0 ? interestRate : undefined,
        });
      } catch (err) {
        const maxLoanAmount = isApiError(err) ? err.meta?.maxLoanAmount : undefined;
        if (typeof maxLoanAmount === 'string') {
          throw new Error(
            `Loan request exceeds loan-to-value limit. Maximum: ${formatAmount(maxLoanAmount)} ${community.asset_code}`
          );
        }
        throw err;
      }

      setIsRequestOpen(false);
      setRequestAmount('');
      setRequestPurpose('');
      setRequestInterestRate(0);
      setRequestDueAt('');

      void refreshLoans();
    } catch (err) {
      setRequestError(err instanceof Error ? err.message : 'Failed to request loan');
    } finally {
      setRequestSubmitting(false);
    }
  };

  /**
   * Idempotency-Key for the repayment currently being attempted (#1086).
   * Kept while the same loan and amount are retried, dropped on success; a
   * different amount is a different request and gets a fresh key.
   */
  const repayKeyFor = (loanId: string, amount: string): string => {
    const current = repayKeyRef.current;
    if (current && current.loanId === loanId && current.amount === amount) return current.key;
    const key = createIdempotencyKey();
    repayKeyRef.current = { loanId, amount, key };
    return key;
  };

  /** Idempotency-Key for the disbursement currently being confirmed (#1086). */
  const actionKeyFor = (loanId: string): string => {
    const current = actionKeyRef.current;
    if (current && current.id === loanId) return current.key;
    const key = createIdempotencyKey();
    actionKeyRef.current = { id: loanId, key };
    return key;
  };

  const handleRepay = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setRepayError(null);

    if (!repayLoan) return;

    const amount = repayAmount.trim();
    if (!amount || parseFloat(amount) <= 0) {
      setRepayError('Enter a valid amount greater than 0.');
      return;
    }

    if (parseFloat(amount) > parseFloat(repayLoan.outstanding) + 1e-7) {
      setRepayError(
        `Amount exceeds outstanding balance of ${formatAmount(repayLoan.outstanding)} ${repayLoan.asset_code}.`
      );
      return;
    }

    try {
      // One Idempotency-Key per repayment attempt (#1086): a retry after a
      // network failure replays the first result instead of repaying twice,
      // while changing the amount is a new attempt with a new key.
      await api.post<Loan>(
        `/api/v1/loans/${repayLoan.id}/repay`,
        { amount },
        {
          idempotencyKey: repayKeyFor(repayLoan.id, amount),
        }
      );

      repayKeyRef.current = null;
      setRepayLoan(null);
      setRepayAmount('');
      void refreshLoans();
    } catch (err) {
      setRepayError(err instanceof Error ? err.message : 'Failed to repay loan');
    }
  };

  const handleConfirmAction = async () => {
    if (!confirmAction) return;

    const { type, loan } = confirmAction;
    setActionError(null);
    let endpoint = '';

    if (type === 'disburse') {
      endpoint = `${loan.id}/disburse`;
    } else if (type === 'default') {
      endpoint = `${loan.id}/default`;
    } else if (type === 'cancel') {
      endpoint = loan.id;
    }

    try {
      await api.request<Loan>(
        type === 'cancel' ? 'DELETE' : 'POST',
        `/api/v1/loans/${endpoint}`,
        // A retried disbursement must not move the funds twice (#1086).
        type === 'disburse' ? { idempotencyKey: actionKeyFor(loan.id) } : undefined
      );

      actionKeyRef.current = null;
      setConfirmAction(null);
      void refreshLoans();
    } catch (err) {
      setConfirmAction(null);
      setActionError(err instanceof Error ? err.message : `Failed to ${type} loan`);
    }
  };

  return (
    <main className={styles.page} aria-label={`${community.name} loans`}>
      <div className={styles.inner}>
        <Link href={`/communities/${communityId}`} className={styles.backLink}>
          <span className={styles.backArrow} aria-hidden="true" />
          Back to {community.name}
        </Link>

        <header className={styles.header}>
          <h1 className={styles.title}>Loans</h1>
          <p className={styles.subtitle}>{community.name}</p>
          {isMember && (
            <Button
              variant="primary"
              size="md"
              onClick={() => setIsRequestOpen(true)}
              className={styles.requestButton}
            >
              Request Loan
            </Button>
          )}
        </header>

        <section aria-labelledby="loans-heading" className={styles.section}>
          <h2 id="loans-heading" className={styles.sectionHeading}>
            Community Pool Loans
            {loans && (
              <span className={styles.count} aria-label={`${loans.length} loans`}>
                {loans.length}
              </span>
            )}
          </h2>

          {loansLoading && (
            <div className={styles.tableWrapper} aria-label="Loans loading">
              <LoadingSkeleton variant="rect" height={44} count={5} gap={8} label="Loading loans" />
            </div>
          )}

          {actionError && (
            <Alert variant="error" title="Loan action failed">
              {actionError}
            </Alert>
          )}

          {loansError && (
            <Alert variant="error" title="Could not load loans">
              {loansError.message}
            </Alert>
          )}

          {!loansLoading && !loansError && loans && loans.length === 0 && (
            <EmptyState
              title="No loans yet"
              message={
                isMember
                  ? 'Be the first to request a loan from the community pool.'
                  : 'Connect your wallet to request a loan.'
              }
            />
          )}

          {!loansLoading && !loansError && loans && loans.length > 0 && (
            <div className={styles.tableWrapper}>
              <Table<LoanRow>
                columns={columns}
                data={loans as LoanRow[]}
                ariaLabel={`${community.name} loans`}
                emptyMessage="No loans yet."
              />
            </div>
          )}
        </section>

        <Modal
          isOpen={isRequestOpen}
          onClose={() => setIsRequestOpen(false)}
          title="Request a Loan"
        >
          <p className={styles.modalDescription}>
            Borrow from the community pool. Your loan-to-value limit is based on your token
            holdings.
          </p>
          <form onSubmit={handleRequestLoan} noValidate className={styles.form}>
            <div className={styles.field}>
              <label htmlFor={amountInputId} className={styles.label}>
                Amount{' '}
                <span aria-hidden="true" className={styles.requiredMark}>
                  *
                </span>
              </label>
              <input
                id={amountInputId}
                type="number"
                step="0.0000001"
                min="0.0000001"
                value={requestAmount}
                onChange={(e: ChangeEvent<HTMLInputElement>) => setRequestAmount(e.target.value)}
                placeholder="1000"
                className={styles.input}
                required
                aria-required="true"
              />
              <p className={styles.helperText}>
                Maximum amount depends on your {community.asset_code} holdings and the
                community&apos;s LTV limit.
              </p>
            </div>

            <div className={styles.field}>
              <label htmlFor={purposeInputId} className={styles.label}>
                Purpose (optional)
              </label>
              <input
                id={purposeInputId}
                type="text"
                value={requestPurpose}
                onChange={(e: ChangeEvent<HTMLInputElement>) => setRequestPurpose(e.target.value)}
                placeholder="Business expansion, emergency fund, etc."
                maxLength={500}
                className={styles.input}
              />
            </div>

            <div className={styles.field}>
              <label htmlFor={interestRateInputId} className={styles.label}>
                Interest Rate (%)
              </label>
              <input
                id={interestRateInputId}
                type="number"
                step="0.01"
                min="0"
                max="100"
                value={requestInterestRate}
                onChange={(e: ChangeEvent<HTMLInputElement>) =>
                  setRequestInterestRate(parseFloat(e.target.value) || 0)
                }
                placeholder="5"
                className={styles.input}
              />
            </div>

            <div className={styles.field}>
              <label htmlFor={dueAtInputId} className={styles.label}>
                Due Date{' '}
                <span aria-hidden="true" className={styles.requiredMark}>
                  *
                </span>
              </label>
              <input
                id={dueAtInputId}
                type="date"
                value={requestDueAt}
                onChange={(e: ChangeEvent<HTMLInputElement>) => setRequestDueAt(e.target.value)}
                min={new Date(Date.now() + 86400000).toISOString().split('T')[0]} // Tomorrow
                className={styles.input}
                required
                aria-required="true"
              />
            </div>

            {requestError && (
              <Alert variant="error" title="Could not request loan">
                {requestError}
              </Alert>
            )}

            <div className={styles.formActions}>
              <Button type="button" variant="ghost" onClick={() => setIsRequestOpen(false)}>
                Cancel
              </Button>
              <Button
                type="submit"
                variant="primary"
                isLoading={requestSubmitting}
                loadingLabel="Requesting…"
              >
                Request Loan
              </Button>
            </div>
          </form>
        </Modal>

        <Modal isOpen={Boolean(repayLoan)} onClose={() => setRepayLoan(null)} title="Repay Loan">
          <p className={styles.modalDescription}>Repay loan #{repayLoan?.id.slice(0, 8)}…</p>
          <form onSubmit={handleRepay} noValidate className={styles.form}>
            <div className={styles.field}>
              <label htmlFor={repayAmountInputId} className={styles.label}>
                Amount{' '}
                <span aria-hidden="true" className={styles.requiredMark}>
                  *
                </span>
              </label>
              <input
                id={repayAmountInputId}
                type="number"
                step="0.0000001"
                min="0.0000001"
                max={repayLoan?.outstanding}
                value={repayAmount}
                onChange={(e: ChangeEvent<HTMLInputElement>) => setRepayAmount(e.target.value)}
                placeholder={repayLoan?.outstanding}
                className={styles.input}
                required
                aria-required="true"
              />
              <p className={styles.helperText}>
                Outstanding:{' '}
                <strong>
                  {repayLoan
                    ? `${formatAmount(repayLoan.outstanding)} ${repayLoan.asset_code}`
                    : ''}
                </strong>
              </p>
            </div>

            {repayError && (
              <Alert variant="error" title="Could not repay">
                {repayError}
              </Alert>
            )}

            <div className={styles.formActions}>
              <Button type="button" variant="ghost" onClick={() => setRepayLoan(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary">
                Repay
              </Button>
            </div>
          </form>
        </Modal>

        <ConfirmDialog
          isOpen={Boolean(confirmAction)}
          title={
            confirmAction?.type === 'disburse'
              ? 'Disburse Loan?'
              : confirmAction?.type === 'default'
                ? 'Mark Loan as Defaulted?'
                : 'Cancel Loan?'
          }
          description={
            confirmAction
              ? `This will ${confirmAction.type} loan #${confirmAction.loan.id.slice(0, 8)}… for ${formatAmount(confirmAction.loan.amount)} ${confirmAction.loan.asset_code}.`
              : ''
          }
          confirmLabel={
            confirmAction?.type === 'disburse'
              ? 'Disburse'
              : confirmAction?.type === 'default'
                ? 'Mark Defaulted'
                : 'Cancel'
          }
          onConfirm={handleConfirmAction}
          onCancel={() => setConfirmAction(null)}
        />
      </div>
    </main>
  );
}

/** Inline actions for a single loan row. */
function LoanActions({
  loan,
  publicKey,
  onRepay,
  onConfirm,
}: {
  loan: Loan;
  publicKey: string | null;
  onRepay: (loan: Loan) => void;
  onConfirm: (action: ConfirmAction) => void;
}) {
  const isBorrower = publicKey === loan.borrower_address;
  const isLender = publicKey === loan.lender_address;

  // Borrower actions
  if (isBorrower) {
    if (loan.status === 'active') {
      return (
        <Button
          size="sm"
          variant="primary"
          onClick={() => onRepay(loan)}
          aria-label={`Repay loan ${truncateAddress(loan.borrower_address)}`}
        >
          Repay
        </Button>
      );
    }
    if (loan.status === 'pending') {
      return (
        <Button
          size="sm"
          variant="danger"
          onClick={() => onConfirm({ type: 'cancel', loan })}
          aria-label={`Cancel loan ${truncateAddress(loan.borrower_address)}`}
        >
          Cancel
        </Button>
      );
    }
    return <span className={styles.muted}>—</span>;
  }

  // Lender actions (community issuer)
  if (isLender) {
    if (loan.status === 'pending') {
      return (
        <Button
          size="sm"
          variant="primary"
          onClick={() => onConfirm({ type: 'disburse', loan })}
          aria-label={`Disburse loan ${truncateAddress(loan.borrower_address)}`}
        >
          Disburse
        </Button>
      );
    }
    if (loan.status === 'active') {
      return (
        <Button
          size="sm"
          variant="danger"
          onClick={() => onConfirm({ type: 'default', loan })}
          aria-label={`Mark loan ${truncateAddress(loan.borrower_address)} as defaulted`}
        >
          Mark Defaulted
        </Button>
      );
    }
    return <span className={styles.muted}>—</span>;
  }

  // Other members - view only
  return <span className={styles.muted}>—</span>;
}
