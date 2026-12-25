import { act, renderHook } from '@testing-library/react';
import { api } from '@/lib/api';
import { useSetDisplayName } from '../useCommunityMembers';

jest.mock('swr', () => ({
  ...jest.requireActual<object>('swr'),
  mutate: jest.fn().mockResolvedValue(undefined),
}));

const put = jest.spyOn(api, 'put');
const mutate = jest.requireMock('swr').mutate as jest.Mock;
const communityId = 'community-1';
const address = `G${'A'.repeat(55)}`;

afterEach(() => {
  put.mockReset();
  mutate.mockClear();
});

describe('useSetDisplayName', () => {
  it('PUTs the name and revalidates the member list', async () => {
    put.mockResolvedValueOnce({ stellar_address: address, display_name: 'Amina' });
    const { result } = renderHook(() => useSetDisplayName(communityId));

    let member;
    await act(async () => {
      member = await result.current.setDisplayName(address, 'Amina');
    });

    expect(put).toHaveBeenCalledWith(
      `/api/v1/communities/${communityId}/members/${address}/display-name`,
      { displayName: 'Amina' }
    );
    expect(member).toEqual({ stellar_address: address, display_name: 'Amina' });
    expect(mutate).toHaveBeenCalledTimes(1);
    expect(result.current.error).toBeNull();
  });

  it('sends null to clear a name', async () => {
    put.mockResolvedValueOnce({ stellar_address: address, display_name: null });
    const { result } = renderHook(() => useSetDisplayName(communityId));

    await act(async () => {
      await result.current.setDisplayName(address, null);
    });

    expect(put.mock.calls[0][1]).toEqual({ displayName: null });
  });

  it('reports the API error and does not revalidate on failure', async () => {
    put.mockRejectedValueOnce(new Error('displayName must be at most 32 characters'));
    const { result } = renderHook(() => useSetDisplayName(communityId));

    let member;
    await act(async () => {
      member = await result.current.setDisplayName(address, 'x');
    });

    expect(member).toBeNull();
    expect(result.current.error).toBe('displayName must be at most 32 characters');
    expect(mutate).not.toHaveBeenCalled();
    expect(result.current.submitting).toBe(false);
  });
});
