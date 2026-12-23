import useSWR from 'swr';
import { api } from '@/lib/api';
import { fetcher } from '@/lib/swr';
import type { TransactionLogRow } from '@/hooks/useCommunityTransactions';

export interface VelocityDay {
  /** UTC calendar day, `YYYY-MM-DD`. */
  date: string;
  count: number;
}

export interface TokenVelocity {
  days: VelocityDay[];
  /** Ledger transactions in the window. */
  total: number;
  averagePerDay: number;
  /** True when the window held more rows than the page cap, so `total` is a floor. */
  truncated: boolean;
}

export const VELOCITY_WINDOW_DAYS = 30;
const PAGE_SIZE = 100;
/** Caps the rows read for the window so one busy community cannot trigger unbounded requests. */
const MAX_PAGES = 10;

function dayKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * Buckets audit-log rows into one entry per UTC day for the `windowDays` ending
 * on `now`, including days with no activity so the chart has no gaps. Only rows
 * with a Stellar transaction hash count: the rest were recorded off-ledger.
 */
export function bucketTransactionsByDay(
  rows: Pick<TransactionLogRow, 'created_at' | 'stellar_tx_hash'>[],
  windowDays: number,
  now: Date = new Date()
): VelocityDay[] {
  const counts = new Map<string, number>();
  for (let offset = windowDays - 1; offset >= 0; offset -= 1) {
    counts.set(dayKey(new Date(now.getTime() - offset * 86_400_000)), 0);
  }
  for (const row of rows) {
    if (!row.stellar_tx_hash) continue;
    const created = new Date(row.created_at);
    if (Number.isNaN(created.getTime())) continue;
    const key = dayKey(created);
    if (counts.has(key)) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return Array.from(counts, ([date, count]) => ({ date, count }));
}

/** Transactions per day for a community over the last {@link VELOCITY_WINDOW_DAYS} days. */
export function useTransactionVelocity(communityId: string) {
  return useSWR<TokenVelocity>(
    communityId ? ['transaction-velocity', communityId] : null,
    async () => {
      const now = new Date();
      const from = new Date(now.getTime() - (VELOCITY_WINDOW_DAYS - 1) * 86_400_000);
      from.setUTCHours(0, 0, 0, 0);

      const rows: TransactionLogRow[] = [];
      let truncated = false;
      for (let page = 1; page <= MAX_PAGES; page += 1) {
        const envelope = await api.raw<TransactionLogRow[]>(
          'GET',
          `/api/v1/transactions/history/${encodeURIComponent(communityId)}`,
          { query: { page, limit: PAGE_SIZE, from: from.toISOString() }, auth: false }
        );
        rows.push(...(envelope.data ?? []));
        const pages = Number(envelope.meta?.pages ?? 1);
        if (page >= pages) break;
        if (page === MAX_PAGES) truncated = true;
      }

      const days = bucketTransactionsByDay(rows, VELOCITY_WINDOW_DAYS, now);
      const total = days.reduce((sum, day) => sum + day.count, 0);
      return {
        days,
        total,
        averagePerDay: total / VELOCITY_WINDOW_DAYS,
        truncated,
      };
    }
  );
}

export interface TokenHolder {
  account: string;
  balance: string;
}

/**
 * Accounts holding a community's token, from Horizon via the backend. Pass an
 * empty code or issuer to defer the request.
 */
export function useTokenHolders(assetCode: string | undefined, assetIssuer: string | undefined) {
  return useSWR<TokenHolder[]>(
    assetCode && assetIssuer
      ? `/api/v1/tokens/holders/${encodeURIComponent(assetCode)}/${encodeURIComponent(assetIssuer)}`
      : null,
    fetcher
  );
}
