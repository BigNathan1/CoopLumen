'use client';

import { useCallback, useId, useState } from 'react';
import { Modal } from '@/components/ui/Modal';
import { Textarea } from '@/components/ui/Textarea';
import { useLoanActions } from '@/hooks/useLoanActions';
import type { Loan } from '@/hooks/useLoans';
import { useWallet } from '@/hooks/useWallet';
import styles from './LoanActions.module.css';

interface Props {
  loan: Loan;
  /** Optional override for the signed-in address; defaults to the connected wallet. */
  currentUserAddress?: string | null;
}

const AMOUNT_RE = /^\d+(\.\d{1,7})?$/;
const MAX_NOTE_LENGTH = 280;

function isLoanOverdue(loan: Pick<Loan, 'due_at'>): boolean {
  if (!loan.due_at) return false;
  const dueTime = Date.parse(loan.due_at);
  return Number.isFinite(dueTime) && dueTime < Date.now();
}

export function LoanActions({ loan, currentUserAddress }: Props) {
  const { publicKey } = useWallet();
  const { disburse, repay, markDefaulted, cancel, pending, error, clearError } = useLoanActions(
    loan.id
  );
  const [amount, setAmount] = useState('');
  const [defaultDialogOpen, setDefaultDialogOpen] = useState(false);
  const [defaultNote, setDefaultNote] = useState('');
  const defaultDescId = useId();

  const activeAddress = currentUserAddress !== undefined ? currentUserAddress : publicKey;
  const isLender = Boolean(activeAddress && activeAddress === loan.lender_address);
  const canMarkDefaulted = loan.status === 'active' && isLender && isLoanOverdue(loan);

  const outstanding = Number(loan.outstanding);
  const amountValid =
    AMOUNT_RE.test(amount) && Number(amount) > 0 && Number(amount) <= outstanding + 1e-7;

  const closeDefaultDialog = useCallback(() => {
    if (pending) return;
    clearError?.();
    setDefaultNote('');
    setDefaultDialogOpen(false);
  }, [pending, clearError]);

  // Terminal states have no available actions.
  if (loan.status === 'repaid' || loan.status === 'defaulted' || loan.status === 'cancelled') {
    return null;
  }

  const openDefaultDialog = () => {
    clearError?.();
    setDefaultNote('');
    setDefaultDialogOpen(true);
  };

  const handleConfirmDefault = async () => {
    if (pending) return;
    const trimmedNote = defaultNote.trim();
    const updated = await markDefaulted(trimmedNote || undefined);
    if (updated) {
      setDefaultNote('');
      setDefaultDialogOpen(false);
    }
  };

  return (
    <div className={styles.actions}>
      {loan.status === 'pending' && (
        <div className={styles.row}>
          <button className={styles.primary} onClick={() => void disburse()} disabled={pending}>
            {pending ? 'Working…' : 'Disburse'}
          </button>
          <button className={styles.ghost} onClick={() => void cancel()} disabled={pending}>
            Cancel
          </button>
        </div>
      )}

      {loan.status === 'active' && (
        <>
          <div className={styles.row}>
            <input
              className={styles.input}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              inputMode="decimal"
              placeholder="Repay amount"
              aria-label="Repay amount"
            />
            <button
              className={styles.primary}
              onClick={() => {
                void repay(amount).then((loan) => loan && setAmount(''));
              }}
              disabled={pending || !amountValid}
            >
              {pending ? 'Working…' : 'Repay'}
            </button>
          </div>
          {canMarkDefaulted && (
            <button
              type="button"
              className={styles.danger}
              onClick={openDefaultDialog}
              disabled={pending}
            >
              Mark as defaulted
            </button>
          )}
        </>
      )}

      {error && !defaultDialogOpen && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}

      <Modal
        isOpen={defaultDialogOpen}
        onClose={closeDefaultDialog}
        title="Mark loan as defaulted"
        ariaDescribedBy={defaultDescId}
        closeOnBackdrop={!pending}
        initialFocus="first"
      >
        <div
          role="alertdialog"
          aria-modal="true"
          aria-describedby={defaultDescId}
          className={styles.dialogBody}
        >
          <p id={defaultDescId} className={styles.dialogWarning}>
            Marking this loan as defaulted is permanent and cannot be undone. This default will be
            recorded against the borrower&apos;s community reputation and lower their reputation
            score.
          </p>

          <Textarea
            label="Note (optional)"
            value={defaultNote}
            onChange={(e) => setDefaultNote(e.target.value)}
            maxLength={MAX_NOTE_LENGTH}
            rows={3}
            placeholder="Add context for the default record…"
            helperText="Recorded in the loan's audit history."
            disabled={pending}
          />

          {error && (
            <p role="alert" className={styles.dialogError}>
              {error}
            </p>
          )}

          <div className={styles.dialogActions}>
            <button
              type="button"
              className={styles.ghost}
              onClick={closeDefaultDialog}
              disabled={pending}
            >
              Cancel
            </button>
            <button
              type="button"
              className={styles.dangerSolid}
              onClick={() => void handleConfirmDefault()}
              disabled={pending}
              aria-busy={pending}
            >
              {pending ? 'Marking as defaulted…' : 'Confirm default'}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
