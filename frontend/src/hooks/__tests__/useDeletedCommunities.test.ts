import { act, renderHook } from '@testing-library/react';
import { api } from '@/lib/api';
import { useRestoreCommunity } from '../useDeletedCommunities';

jest.mock('swr', () => ({
  ...jest.requireActual<object>('swr'),
  mutate: jest.fn().mockResolvedValue(undefined),
}));

const post = jest.spyOn(api, 'post');
const mutate = jest.requireMock('swr').mutate as jest.Mock;

afterEach(() => {
  post.mockReset();
  mutate.mockClear();
});

describe('useRestoreCommunity', () => {
  it('POSTs the restore and refreshes the deleted and community lists', async () => {
    post.mockResolvedValueOnce({ id: 'c1', restored: true });
    const { result } = renderHook(() => useRestoreCommunity());

    let ok;
    await act(async () => {
      ok = await result.current.restore('c1');
    });

    expect(ok).toBe(true);
    expect(post).toHaveBeenCalledWith('/api/v1/communities/c1/restore');
    const [matches] = mutate.mock.calls[0] as [(key: unknown) => boolean];
    expect(matches('/api/v1/communities/deleted')).toBe(true);
    expect(matches('/api/v1/communities?page=1')).toBe(true);
    expect(matches('/api/v1/loans')).toBe(false);
    expect(result.current.restoringId).toBeNull();
  });

  it('surfaces the grace-period error from the API', async () => {
    post.mockRejectedValueOnce(new Error('Restore period of 30 days has elapsed'));
    const { result } = renderHook(() => useRestoreCommunity());

    let ok;
    await act(async () => {
      ok = await result.current.restore('c1');
    });

    expect(ok).toBe(false);
    expect(result.current.error).toBe('Restore period of 30 days has elapsed');
    expect(mutate).not.toHaveBeenCalled();
  });
});
