import type { ReactNode } from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { SWRConfig } from 'swr';
import { api } from '@/lib/api';
import { useCommunityAnalytics } from '../useCommunityAnalytics';

function wrapper({ children }: { children: ReactNode }) {
  return (
    <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>{children}</SWRConfig>
  );
}

afterEach(() => {
  jest.restoreAllMocks();
});

describe('useCommunityAnalytics', () => {
  it('fetches the loan analytics for the community', async () => {
    const get = jest.spyOn(api, 'get').mockResolvedValue({ total_loans: 3 });

    const { result } = renderHook(() => useCommunityAnalytics('community-1'), { wrapper });

    await waitFor(() => expect(result.current.data).toEqual({ total_loans: 3 }));
    expect(get).toHaveBeenCalledWith('/api/v1/analytics/community-1');
  });

  it('does not fetch without a community id', () => {
    const get = jest.spyOn(api, 'get');

    renderHook(() => useCommunityAnalytics(''), { wrapper });

    expect(get).not.toHaveBeenCalled();
  });

  it('surfaces a failed request as an error', async () => {
    jest.spyOn(api, 'get').mockRejectedValue(new Error('boom'));

    const { result } = renderHook(() => useCommunityAnalytics('community-1'), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <SWRConfig
          value={{ provider: () => new Map(), dedupingInterval: 0, shouldRetryOnError: false }}
        >
          {children}
        </SWRConfig>
      ),
    });

    await waitFor(() => expect(result.current.error).toBeDefined());
  });
});
