import type { ReactNode } from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { SWRConfig } from 'swr';
import { api } from '@/lib/api';
import {
  bucketTransactionsByDay,
  useTokenHolders,
  useTransactionVelocity,
} from '../useTokenVelocity';

const hash = 'c'.repeat(64);

function wrapper({ children }: { children: ReactNode }) {
  return (
    <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>{children}</SWRConfig>
  );
}

afterEach(() => {
  jest.restoreAllMocks();
});

describe('bucketTransactionsByDay', () => {
  const now = new Date('2026-03-10T12:00:00Z');

  it('returns one bucket per day, oldest first, including empty days', () => {
    const days = bucketTransactionsByDay([], 3, now);

    expect(days).toEqual([
      { date: '2026-03-08', count: 0 },
      { date: '2026-03-09', count: 0 },
      { date: '2026-03-10', count: 0 },
    ]);
  });

  it('counts ledger transactions per UTC day', () => {
    const days = bucketTransactionsByDay(
      [
        { created_at: '2026-03-10T01:00:00Z', stellar_tx_hash: hash },
        { created_at: '2026-03-10T23:59:00Z', stellar_tx_hash: hash },
        { created_at: '2026-03-09T10:00:00Z', stellar_tx_hash: hash },
      ],
      3,
      now
    );

    expect(days.map((d) => d.count)).toEqual([0, 1, 2]);
  });

  it('ignores off-ledger rows, rows outside the window and unreadable dates', () => {
    const days = bucketTransactionsByDay(
      [
        { created_at: '2026-03-10T01:00:00Z', stellar_tx_hash: null },
        { created_at: '2026-01-01T00:00:00Z', stellar_tx_hash: hash },
        { created_at: 'not a date', stellar_tx_hash: hash },
      ],
      3,
      now
    );

    expect(days.every((d) => d.count === 0)).toBe(true);
  });
});

describe('useTransactionVelocity', () => {
  it('reads the history window and reports totals and the daily average', async () => {
    const today = new Date().toISOString();
    const raw = jest.spyOn(api, 'raw').mockResolvedValue({
      data: [
        { id: '1', created_at: today, stellar_tx_hash: hash },
        { id: '2', created_at: today, stellar_tx_hash: hash },
        { id: '3', created_at: today, stellar_tx_hash: null },
      ],
      meta: { pages: 1 },
    });

    const { result } = renderHook(() => useTransactionVelocity('community-1'), { wrapper });

    await waitFor(() => expect(result.current.data).toBeDefined());

    expect(raw).toHaveBeenCalledTimes(1);
    expect(raw.mock.calls[0][1]).toBe('/api/v1/transactions/history/community-1');
    expect(raw.mock.calls[0][2]).toMatchObject({ query: { page: 1, limit: 100 }, auth: false });
    expect(result.current.data?.days).toHaveLength(30);
    expect(result.current.data?.total).toBe(2);
    expect(result.current.data?.averagePerDay).toBeCloseTo(2 / 30);
    expect(result.current.data?.truncated).toBe(false);
  });

  it('follows pagination and flags a truncated window at the page cap', async () => {
    const raw = jest.spyOn(api, 'raw').mockResolvedValue({ data: [], meta: { pages: 50 } });

    const { result } = renderHook(() => useTransactionVelocity('community-1'), { wrapper });

    await waitFor(() => expect(result.current.data).toBeDefined());

    expect(raw).toHaveBeenCalledTimes(10);
    expect(result.current.data?.truncated).toBe(true);
  });

  it('does not fetch without a community id', () => {
    const raw = jest.spyOn(api, 'raw');

    renderHook(() => useTransactionVelocity(''), { wrapper });

    expect(raw).not.toHaveBeenCalled();
  });
});

describe('useTokenHolders', () => {
  it('defers until the asset is known', () => {
    const get = jest.spyOn(api, 'get');

    renderHook(() => useTokenHolders(undefined, undefined), { wrapper });

    expect(get).not.toHaveBeenCalled();
  });

  it('requests the holders of the asset', async () => {
    const get = jest.spyOn(api, 'get').mockResolvedValue([{ account: 'GA', balance: '1' }]);

    const { result } = renderHook(() => useTokenHolders('SOLR', 'GISSUER'), { wrapper });

    await waitFor(() => expect(result.current.data).toHaveLength(1));
    expect(get).toHaveBeenCalledWith('/api/v1/tokens/holders/SOLR/GISSUER');
  });
});
