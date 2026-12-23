'use client';

import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { CommunityLoanAnalytics } from '@/hooks/useCommunityAnalytics';
import styles from './Analytics.module.css';

export interface LoanBreakdownChartProps {
  analytics: CommunityLoanAnalytics;
}

/** Loans by status as a bar chart, with the same figures in a table for screen readers. */
export function LoanBreakdownChart({ analytics }: LoanBreakdownChartProps) {
  const pending = Math.max(
    0,
    analytics.total_loans -
      analytics.active_loans -
      analytics.repaid_loans -
      analytics.defaulted_loans
  );
  const data = [
    { status: 'Active', loans: analytics.active_loans },
    { status: 'Repaid', loans: analytics.repaid_loans },
    { status: 'Defaulted', loans: analytics.defaulted_loans },
    { status: 'Pending', loans: pending },
  ];
  const summary = `Loans by status: ${data.map((d) => `${d.status} ${d.loans}`).join(', ')}.`;

  return (
    <figure className={styles.chart} aria-labelledby="loan-breakdown-title">
      <figcaption id="loan-breakdown-title" className={styles.chartTitle}>
        Loans by status
      </figcaption>
      <div className={styles.chartCanvas} role="img" aria-label={summary}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid stroke="var(--color-border)" strokeDasharray="3 3" vertical={false} />
            <XAxis dataKey="status" stroke="var(--color-text-muted)" tickLine={false} />
            <YAxis allowDecimals={false} stroke="var(--color-text-muted)" tickLine={false} />
            <Tooltip
              cursor={{ fill: 'var(--color-surface-hover)' }}
              contentStyle={{
                background: 'var(--color-surface-raised)',
                border: '1px solid var(--color-border)',
                borderRadius: 'var(--radius-md)',
                color: 'var(--color-text)',
              }}
            />
            <Bar dataKey="loans" name="Loans" fill="var(--color-primary)" radius={[4, 4, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <table className="sr-only">
        <caption>Loans by status</caption>
        <thead>
          <tr>
            <th scope="col">Status</th>
            <th scope="col">Loans</th>
          </tr>
        </thead>
        <tbody>
          {data.map((row) => (
            <tr key={row.status}>
              <th scope="row">{row.status}</th>
              <td>{row.loans}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
