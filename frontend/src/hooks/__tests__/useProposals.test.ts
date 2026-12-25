import { renderHook } from '@testing-library/react';
import useSWR from 'swr';
import { useProposals } from '../useProposals';
import type { ProposalStatus } from '../useProposal';

jest.mock('swr', () => ({ __esModule: true, default: jest.fn() }));

const mockedUseSWR = useSWR as jest.Mock;

function mockSwR(overrides: Record<string, unknown> = {}) {
  mockedUseSWR.mockReturnValue({
    data: undefined,
    error: undefined,
    isLoading: false,
    ...overrides,
  });
}

describe('useProposals', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockSwR();
  });

  it('builds the community proposals URL without a status filter', () => {
    renderHook(() => useProposals('community-1'));

    expect(mockedUseSWR).toHaveBeenCalledWith(
      '/api/v1/proposals?communityId=community-1',
      expect.any(Function)
    );
  });

  it('appends the status query parameter when one is supplied', () => {
    renderHook(() => useProposals('community-1', 'active'));
    renderHook(() => useProposals('community-1', 'passed'));

    expect(mockedUseSWR).toHaveBeenNthCalledWith(
      1,
      '/api/v1/proposals?communityId=community-1&status=active',
      expect.any(Function)
    );
    expect(mockedUseSWR).toHaveBeenNthCalledWith(
      2,
      '/api/v1/proposals?communityId=community-1&status=passed',
      expect.any(Function)
    );
  });

  it('uses a null key and does not load when the community id is missing', () => {
    for (const communityId of [null, undefined, '']) {
      const { result } = renderHook(() => useProposals(communityId));

      expect(mockedUseSWR).toHaveBeenCalledWith(null, expect.any(Function));
      expect(result.current.data).toBeUndefined();
      expect(result.current.isLoading).toBe(false);
      expect(result.current.error).toBeUndefined();
    }
  });

  it('returns the SWR data, error and loading state when enabled', () => {
    const proposals = [{ id: 'prop-1', status: 'active' as ProposalStatus }];
    mockSwR({ data: proposals, isLoading: true });

    const { result } = renderHook(() => useProposals('community-1'));

    expect(result.current.data).toBe(proposals);
    expect(result.current.isLoading).toBe(true);
  });

  it('exposes refresh which triggers SWR mutate', () => {
    const mutate = jest.fn();
    mockSwR({ mutate });

    const { result } = renderHook(() => useProposals('community-1'));

    result.current.refresh();
    expect(mutate).toHaveBeenCalledTimes(1);
  });
});
