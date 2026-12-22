'use client';

import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { VelocityDay } from '@/hooks/useTokenVelocity';
import styles from './Analytics.module.css';

export interface TransactionVelocityChartProps {
  days: VelocityDay[];
}

/** `2026-03-04` as `Mar 4`, read as UTC so the label matches the bucket. */
function shortDay(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

/** Transactions per day as an area chart, with a table of the same figures for screen readers. */
export function TransactionVelocityChart({ days }: TransactionVelocityChartProps) {
  const busiest = days.reduce<VelocityDay | null>(
    (best, day) => (day.count > (best?.count ?? 0) ? day : best),
    null
  );
  const summary = busiest
    ? `Transactions per day over the last ${days.length} days. Busiest day ${shortDay(busiest.date)} with ${busiest.count}.`
    : `Transactions per day over the last ${days.length} days. No transactions in this period.`;

  return (
    <figure className={styles.chart} aria-labelledby="velocity-title">
      <figcaption id="velocity-title" className={styles.chartTitle}>
        Transactions per day
      </figcaption>
      <div className={styles.chartCanvas} role="img" aria-label={summary}>
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={days} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid stroke="var(--color-border)" strokeDasharray="3 3" vertical={false} />
            <XAxis
              dataKey="date"
              tickFormatter={shortDay}
              stroke="var(--color-text-muted)"
              tickLine={false}
              minTickGap={24}
            />
            <YAxis allowDecimals={false} stroke="var(--color-text-muted)" tickLine={false} />
            <Tooltip
              labelFormatter={(label) => shortDay(String(label))}
              contentStyle={{
                background: 'var(--color-surface-raised)',
                border: '1px solid var(--color-border)',
                borderRadius: 'var(--radius-md)',
                color: 'var(--color-text)',
              }}
            />
            <Area
              type="monotone"
              dataKey="count"
              name="Transactions"
              stroke="var(--color-primary)"
              fill="var(--color-primary-subtle)"
              strokeWidth={2}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
      <table className="sr-only">
        <caption>Transactions per day</caption>
        <thead>
          <tr>
            <th scope="col">Day</th>
            <th scope="col">Transactions</th>
          </tr>
        </thead>
        <tbody>
          {days.map((day) => (
            <tr key={day.date}>
              <th scope="row">{shortDay(day.date)}</th>
              <td>{day.count}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
