import { act, renderHook, waitFor } from '@testing-library/react';
import { SWRConfig } from 'swr';
import type { ReactNode } from 'react';
import { api, ApiError } from '@/lib/api';
import {
  NOTIFICATIONS_POLL_INTERVAL_MS,
  getNotificationHref,
  useNotifications,
  type Notification,
} from '../useNotifications';

jest.mock('@/lib/api', () => ({
  ...jest.requireActual('@/lib/api'),
  api: { get: jest.fn(), post: jest.fn(), patch: jest.fn() },
}));

const mockApi = api as jest.Mocked<typeof api>;

function make(overrides: Partial<Notification> = {}): Notification {
  return {
    id: 'n1',
    stellar_address: 'GABC',
    community_id: 'c1',
    type: 'loan_funded',
    title: 'Loan funded',
    body: null,
    metadata: null,
    read_at: null,
    created_at: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

const wrapper = ({ children }: { children: ReactNode }) => (
  <SWRConfig
    value={{
      provider: () => new Map(),
      fetcher: (path: string) => api.get(path),
      dedupingInterval: 0,
      errorRetryCount: 0,
    }}
  >
    {children}
  </SWRConfig>
);

describe('useNotifications', () => {
  beforeEach(() => jest.resetAllMocks());

  it('polls no more often than every 30 seconds', () => {
    expect(NOTIFICATIONS_POLL_INTERVAL_MS).toBeGreaterThanOrEqual(30_000);
  });

  it('loads notifications and counts the unread ones', async () => {
    mockApi.get.mockResolvedValue([make(), make({ id: 'n2', read_at: '2026-01-02T00:00:00Z' })]);
    const { result } = renderHook(() => useNotifications(), { wrapper });

    expect(result.current.isLoading).toBe(true);
    await waitFor(() => expect(result.current.notifications).toHaveLength(2));
    expect(result.current.unreadCount).toBe(1);
  });

  it('does not fetch when disabled', () => {
    const { result } = renderHook(() => useNotifications({ enabled: false }), { wrapper });
    expect(mockApi.get).not.toHaveBeenCalled();
    expect(result.current.isLoading).toBe(false);
  });

  it('exposes fetch errors', async () => {
    mockApi.get.mockRejectedValue(new Error('down'));
    const { result } = renderHook(() => useNotifications(), { wrapper });
    await waitFor(() => expect(result.current.error).toBeDefined());
    expect(result.current.notifications).toEqual([]);
  });

  it('stops polling and reports unavailable when the endpoint is missing (404)', async () => {
    mockApi.get.mockRejectedValue(new ApiError('Not found', { status: 404 }));
    const { result } = renderHook(() => useNotifications(), { wrapper });
    await waitFor(() => expect(result.current.available).toBe(false));
    const calls = mockApi.get.mock.calls.length;
    expect(calls).toBe(1);
  });

  it('stays available after other errors', async () => {
    mockApi.get.mockRejectedValue(new ApiError('Server error', { status: 500 }));
    const { result } = renderHook(() => useNotifications(), { wrapper });
    await waitFor(() => expect(result.current.error).toBeDefined());
    expect(result.current.available).toBe(true);
  });

  it('marks one notification read', async () => {
    mockApi.get.mockResolvedValue([make()]);
    mockApi.patch.mockResolvedValue({ ...make(), read_at: '2026-01-03T00:00:00Z' });
    const { result } = renderHook(() => useNotifications(), { wrapper });
    await waitFor(() => expect(result.current.unreadCount).toBe(1));

    mockApi.get.mockResolvedValue([make({ read_at: '2026-01-03T00:00:00Z' })]);
    await act(async () => {
      await result.current.markRead('n1');
    });

    expect(mockApi.patch).toHaveBeenCalledWith('/api/v1/notifications/n1/read');
    await waitFor(() => expect(result.current.unreadCount).toBe(0));
  });

  it('marks all read', async () => {
    mockApi.get.mockResolvedValue([make(), make({ id: 'n2' })]);
    mockApi.post.mockResolvedValue({ updated: 2 });
    const { result } = renderHook(() => useNotifications(), { wrapper });
    await waitFor(() => expect(result.current.unreadCount).toBe(2));

    mockApi.get.mockResolvedValue([
      make({ read_at: '2026-01-03T00:00:00Z' }),
      make({ id: 'n2', read_at: '2026-01-03T00:00:00Z' }),
    ]);
    await act(async () => {
      await result.current.markAllRead();
    });

    expect(mockApi.post).toHaveBeenCalledWith('/api/v1/notifications/read-all');
    await waitFor(() => expect(result.current.unreadCount).toBe(0));
  });

  it('rolls back and reports an error when marking read fails', async () => {
    mockApi.get.mockResolvedValue([make()]);
    mockApi.patch.mockRejectedValue(new Error('server error'));
    const { result } = renderHook(() => useNotifications(), { wrapper });
    await waitFor(() => expect(result.current.unreadCount).toBe(1));

    await act(async () => {
      await result.current.markRead('n1');
    });

    expect(result.current.actionError).toBe('server error');
    expect(result.current.unreadCount).toBe(1);
  });
});

describe('getNotificationHref', () => {
  it('links loan notifications to the loan', () => {
    expect(getNotificationHref(make({ metadata: { loan_id: 'l 1' } }))).toBe(
      '/communities/c1/loans?loan=l%201'
    );
  });

  it('links proposal notifications to governance, with or without a community', () => {
    expect(
      getNotificationHref(make({ type: 'proposal_passed', metadata: { proposalId: 'p1' } }))
    ).toBe('/communities/c1/governance?proposal=p1');
    expect(getNotificationHref(make({ type: 'proposal_passed', community_id: null }))).toBe(
      '/governance'
    );
  });

  it('falls back to the dashboard for loans without a community', () => {
    expect(getNotificationHref(make({ community_id: null }))).toBe('/dashboard');
  });

  it('links community events to their community pages', () => {
    expect(getNotificationHref(make({ type: 'member_added' }))).toBe('/communities/c1/members');
    expect(getNotificationHref(make({ type: 'token_issued' }))).toBe('/communities/c1/tokens');
    expect(getNotificationHref(make({ type: 'payment_received' }))).toBe(
      '/communities/c1/transactions'
    );
    expect(getNotificationHref(make({ type: 'unknown' }))).toBe('/communities/c1');
  });
});
