import { renderHook, waitFor } from '@testing-library/react';
import { SWRConfig } from 'swr';
import { useCommunityTokens, useTokenHolders, useTokenSupply } from '../useTokens';

/** Minimal stand-in for a fetch Response (jsdom provides no global fetch). */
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

/** Fresh SWR cache per test so responses never leak between cases. */
function wrapper({ children }: { children: React.ReactNode }) {
  return (
    <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>{children}</SWRConfig>
  );
}

beforeAll(() => {
  (global as { fetch?: unknown }).fetch = fetchMock;
});

afterEach(() => {
  fetchMock.mockReset();
});

const TOKEN = {
  id: 'token-1',
  community_id: 'community-1',
  asset_code: 'ECO',
  asset_issuer: 'G' + 'A'.repeat(55),
  distributor_address: 'G' + 'B'.repeat(55),
  total_supply: '1000.0000000',
  name: 'Eco Credit',
  description: null,
  icon_url: null,
  decimals: 7,
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
};

describe('useCommunityTokens', () => {
  it('fetches tokens for the given community', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { data: [TOKEN] }));

    const { result } = renderHook(() => useCommunityTokens('community-1'), { wrapper });

    await waitFor(() => expect(result.current.data).toEqual([TOKEN]));
    expect(String(fetchMock.mock.calls[0][0])).toContain('/api/v1/tokens/community-1');
  });

  it('does not fetch when communityId is missing', () => {
    renderHook(() => useCommunityTokens(null), { wrapper });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('surfaces an error when the request fails', async () => {
    fetchMock.mockResolvedValue(jsonResponse(404, { error: 'Community not found' }));

    const { result } = renderHook(() => useCommunityTokens('missing'), { wrapper });

    await waitFor(() => expect(result.current.error).toBeDefined());
    expect((result.current.error as Error).message).toBe('Community not found');
  });

  it('falls back to a generic error message when the body has no error field', async () => {
    fetchMock.mockResolvedValue(jsonResponse(500, {}));

    const { result } = renderHook(() => useCommunityTokens('community-1'), { wrapper });

    await waitFor(() => expect(result.current.error).toBeDefined());
    expect((result.current.error as Error).message).toMatch(/^Request failed/);
  });
});

describe('useTokenSupply', () => {
  it('fetches circulating supply and URL-encodes assetCode and issuer', async () => {
    const supply = { assetCode: 'CO/OP', issuer: 'G+ISSUER/1', supply: '500.0000000' };
    fetchMock.mockResolvedValue(jsonResponse(200, { data: supply }));

    const { result } = renderHook(() => useTokenSupply('CO/OP', 'G+ISSUER/1'), { wrapper });

    await waitFor(() => expect(result.current.data).toEqual(supply));
    expect(String(fetchMock.mock.calls[0][0])).toContain(
      '/api/v1/tokens/supply/CO%2FOP/G%2BISSUER%2F1'
    );
  });

  it('does not fetch when assetCode or issuer is missing', () => {
    renderHook(() => useTokenSupply(null, 'G' + 'A'.repeat(55)), { wrapper });
    renderHook(() => useTokenSupply('ECO', undefined), { wrapper });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('surfaces an error when the supply request fails', async () => {
    fetchMock.mockResolvedValue(jsonResponse(502, { error: 'Horizon unavailable' }));

    const { result } = renderHook(() => useTokenSupply('ECO', 'G' + 'A'.repeat(55)), { wrapper });

    await waitFor(() => expect(result.current.error).toBeDefined());
    expect((result.current.error as Error).message).toBe('Horizon unavailable');
  });
});

describe('useTokenHolders', () => {
  it('fetches holders and URL-encodes assetCode and issuer', async () => {
    const holders = [{ account: 'G' + 'B'.repeat(55), balance: '125.0000000' }];
    fetchMock.mockResolvedValue(jsonResponse(200, { data: holders }));

    const { result } = renderHook(() => useTokenHolders('A&B', 'G/KEY?1'), { wrapper });

    await waitFor(() => expect(result.current.data).toEqual(holders));
    expect(String(fetchMock.mock.calls[0][0])).toContain(
      '/api/v1/tokens/holders/A%26B/G%2FKEY%3F1'
    );
  });

  it('does not fetch when assetCode or issuer is missing', () => {
    renderHook(() => useTokenHolders('', 'G' + 'A'.repeat(55)), { wrapper });
    renderHook(() => useTokenHolders('ECO', null), { wrapper });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('surfaces an error when the holders request fails', async () => {
    fetchMock.mockResolvedValue(jsonResponse(500, { error: 'Failed to query holders' }));

    const { result } = renderHook(() => useTokenHolders('ECO', 'G' + 'A'.repeat(55)), { wrapper });

    await waitFor(() => expect(result.current.error).toBeDefined());
    expect((result.current.error as Error).message).toBe('Failed to query holders');
  });
});
