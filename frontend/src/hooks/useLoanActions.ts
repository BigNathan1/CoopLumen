import { useState, useCallback, useRef } from 'react';
import { mutate } from 'swr';
import { api, createIdempotencyKey } from '@/lib/api';
import type { paths } from '@/lib/api-types';
import type { Loan } from './useLoans';

export type DisburseLoanInput = NonNullable<
  paths['/api/v1/loans/{id}/disburse']['post']['requestBody']
>['content']['application/json'];

/** Revalidate every cached loan list and reputation view after a lifecycle change. */
function revalidate(): Promise<unknown> {
  return mutate(
    (key) =>
      typeof key === 'string' &&
      (key.includes('/api/v1/loans') || key.includes('/api/v1/reputation')),
    undefined,
    { revalidate: true }
  );
}

/** Sends one lifecycle request; the shared client adds the session and CSRF headers. */
function send(
  path: string,
  method: 'POST' | 'DELETE',
  body?: unknown,
  idempotencyKey?: string
): Promise<Loan> {
  return api.request<Loan>(method, `/api/v1/loans/${path}`, { body, idempotencyKey });
}

/**
 * Loan lifecycle transitions (disburse, repay, default, cancel). Each hits the
 * matching endpoint and revalidates the loan and reputation caches. A single
 * `pending`/`error` pair covers whichever action is in flight for one card.
 *
 * Disburse, repay and default are money-moving writes, so each action keeps
 * one `Idempotency-Key` (#1086): generated on the first attempt, reused if the
 * request is retried after a network failure, and dropped once it succeeds so
 * the next tap is a genuinely new action. A retry that reaches the backend
 * while the first attempt is still running gets a 409 and is surfaced as an
 * error rather than executed twice.
 */
export function useLoanActions(loanId: string) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const idempotencyKeys = useRef<Record<string, string>>({});

  /** The key for `action`, created on first use and kept across retries. */
  const keyFor = useCallback((action: string): string => {
    const keys = idempotencyKeys.current;
    if (!keys[action]) keys[action] = createIdempotencyKey();
    return keys[action];
  }, []);

  /** Forget the key once the action succeeded, so the next one starts fresh. */
  const releaseKey = useCallback((action: string): void => {
    delete idempotencyKeys.current[action];
  }, []);

  const run = useCallback(
    async (action: string, fn: () => Promise<Loan>): Promise<Loan | null> => {
      setPending(true);
      setError(null);
      try {
        const loan = await fn();
        releaseKey(action);
        await revalidate();
        return loan;
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Action failed');
        return null;
      } finally {
        setPending(false);
      }
    },
    [releaseKey]
  );

  const clearError = useCallback(() => {
    setError(null);
  }, []);

  const disburse = useCallback(
    (params?: DisburseLoanInput) =>
      run('disburse', () => send(`${loanId}/disburse`, 'POST', params, keyFor('disburse'))),
    [loanId, run, keyFor]
  );
  const repay = useCallback(
    (amount: string) =>
      run('repay', () => send(`${loanId}/repay`, 'POST', { amount }, keyFor('repay'))),
    [loanId, run, keyFor]
  );
  const markDefaulted = useCallback(
    (note?: string) => {
      const trimmed = note?.trim();
      return run('default', () =>
        send(`${loanId}/default`, 'POST', trimmed ? { note: trimmed } : {}, keyFor('default'))
      );
    },
    [loanId, run, keyFor]
  );
  const cancel = useCallback(() => run('cancel', () => send(loanId, 'DELETE')), [loanId, run]);

  return { disburse, repay, markDefaulted, cancel, pending, error, clearError };
}
