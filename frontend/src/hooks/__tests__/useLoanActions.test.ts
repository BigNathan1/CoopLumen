import { renderHook, act } from '@testing-library/react';
import { useLoanActions } from '../useLoanActions';

const mutate = jest.fn().mockResolvedValue(undefined);
jest.mock('swr', () => ({
  mutate: (...args: unknown[]) => mutate(...args),
}));

const loanId = 'loan-1';

function jsonResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ 'content-type': 'application/json' }),
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

const fetchMock = jest.fn();

beforeAll(() => {
  (global as { fetch?: unknown }).fetch = fetchMock;
});

afterEach(() => {
  fetchMock.mockReset();
  mutate.mockClear();
});

describe('useLoanActions', () => {
  it('disburses via POST and revalidates', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { data: { id: loanId, status: 'active' } }));
    const { result } = renderHook(() => useLoanActions(loanId));

    await act(async () => {
      await result.current.disburse();
    });

    const [url, options] = fetchMock.mock.calls[0];
    expect(String(url)).toContain(`/api/v1/loans/${loanId}/disburse`);
    expect(options).toMatchObject({ method: 'POST' });
    expect(mutate).toHaveBeenCalledTimes(1);
  });

  it('repays with the amount in the body', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { data: { id: loanId, status: 'active' } }));
    const { result } = renderHook(() => useLoanActions(loanId));

    await act(async () => {
      await result.current.repay('25');
    });

    const [url, options] = fetchMock.mock.calls[0];
    expect(String(url)).toContain(`/api/v1/loans/${loanId}/repay`);
    expect(JSON.parse((options as RequestInit).body as string)).toEqual({ amount: '25' });
  });

  it('cancels via DELETE', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { data: { id: loanId } }));
    const { result } = renderHook(() => useLoanActions(loanId));

    await act(async () => {
      await result.current.cancel();
    });

    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: 'DELETE' });
  });

  it('marks a loan defaulted with an optional note and revalidates', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { data: { id: loanId, status: 'defaulted' } }));
    const { result } = renderHook(() => useLoanActions(loanId));

    await act(async () => {
      await result.current.markDefaulted('  Borrower missed payment  ');
    });

    const [url, options] = fetchMock.mock.calls[0];
    expect(String(url)).toContain(`/api/v1/loans/${loanId}/default`);
    expect(options).toMatchObject({ method: 'POST' });
    expect(JSON.parse((options as RequestInit).body as string)).toEqual({
      note: 'Borrower missed payment',
    });
    expect(mutate).toHaveBeenCalledTimes(1);
  });

  it('marks a loan defaulted with an empty object when note is omitted or blank', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { data: { id: loanId, status: 'defaulted' } }));
    const { result } = renderHook(() => useLoanActions(loanId));

    await act(async () => {
      await result.current.markDefaulted('   ');
    });

    const [, options] = fetchMock.mock.calls[0];
    expect(JSON.parse((options as RequestInit).body as string)).toEqual({});
  });

  it('surfaces 403 errors when marking a loan defaulted fails', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(403, { error: 'Only the lender can default this loan' })
    );
    const { result } = renderHook(() => useLoanActions(loanId));

    let response: unknown;
    await act(async () => {
      response = await result.current.markDefaulted('overdue');
    });

    expect(response).toBeNull();
    expect(result.current.error).toBe('Only the lender can default this loan');
    expect(mutate).not.toHaveBeenCalled();

    act(() => {
      result.current.clearError();
    });
    expect(result.current.error).toBeNull();
  });

  it('surfaces an error and does not revalidate on failure', async () => {
    fetchMock.mockResolvedValue(jsonResponse(409, { error: 'Cannot disburse' }));
    const { result } = renderHook(() => useLoanActions(loanId));

    await act(async () => {
      await result.current.disburse();
    });

    expect(result.current.error).toBe('Cannot disburse');
    expect(mutate).not.toHaveBeenCalled();
  });
});
