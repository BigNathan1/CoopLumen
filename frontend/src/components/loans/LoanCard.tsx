'use client';

import { useState } from 'react';
import type { Loan } from '@/hooks/useLoans';
import { MemberName } from '@/components/ui/MemberName';
import { useXlmPrice, toUsdEquivalent } from '@/hooks/useXlmPrice';
import { LoanActions } from './LoanActions';
import { LoanHistory } from './LoanHistory';
import styles from './LoanCard.module.css';

interface Props {
  loan: Loan;
}

function formatAmount(value: string): string {
  return parseFloat(value).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 7,
  });
}

export function LoanCard({ loan }: Props) {
  const [showHistory, setShowHistory] = useState(false);
  const rate = Number(loan.interest_rate ?? 0);
  const outstanding = Number(loan.outstanding);
  const isXlm = (loan.asset_code ?? '').toUpperCase() === 'XLM';
  const { data } = useXlmPrice('USD');
  const fiat = isXlm ? toUsdEquivalent(loan.amount, data?.price) : null;

  return (
    <article className={styles.card}>
      <div className={styles.header}>
        <span className={styles.amount}>
          {formatAmount(loan.amount)} <span className={styles.asset}>{loan.asset_code}</span>
          {fiat && <span className={styles.fiat}>≈ {fiat}</span>}
        </span>
        <span className={`${styles.status} ${styles[loan.status]}`}>{loan.status}</span>
      </div>

      {rate > 0 && (
        <div className={styles.interest}>
          {rate}% interest · {formatAmount(loan.total_due)} {loan.asset_code} due
        </div>
      )}

      {loan.purpose && <p className={styles.purpose}>{loan.purpose}</p>}

      <div className={styles.parties}>
        <span>
          Borrower <MemberName address={loan.borrower_address} name={loan.borrower_name} />
        </span>
        <span>
          Lender <MemberName address={loan.lender_address} name={loan.lender_name} />
        </span>
      </div>

      {loan.status === 'active' && outstanding > 0 && (
        <div className={styles.outstanding}>
          Outstanding {formatAmount(loan.outstanding)} {loan.asset_code}
        </div>
      )}

      <LoanActions loan={loan} />

      <button
        className={styles.historyToggle}
        onClick={() => setShowHistory((v) => !v)}
        aria-expanded={showHistory}
      >
        {showHistory ? 'Hide history' : 'Show history'}
      </button>

      {showHistory && <LoanHistory loanId={loan.id} />}
    </article>
  );
}
