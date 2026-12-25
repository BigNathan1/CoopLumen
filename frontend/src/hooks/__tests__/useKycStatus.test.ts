import { renderHook } from '@testing-library/react';
import useSWR from 'swr';
import { useKycStatus } from '../useKycStatus';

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

describe('useKycStatus', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockSwR();
  });

  it('does not request anything when there is no address', () => {
    for (const address of [null, undefined, '']) {
      const { result } = renderHook(() => useKycStatus(address));

      expect(mockedUseSWR).toHaveBeenCalledWith(null, expect.any(Function), expect.any(Object));
      expect(result.current.data).toBeUndefined();
    }
  });

  it('requests the status endpoint for the given address', () => {
    renderHook(() => useKycStatus('G' + 'A'.repeat(55)));

    expect(mockedUseSWR).toHaveBeenCalledWith(
      '/api/v1/kyc/status/G' + 'A'.repeat(55),
      expect.any(Function),
      expect.objectContaining({ revalidateOnFocus: false })
    );
  });

  it('returns the SWR data, error and loading state', () => {
    mockSwR({ data: { address: 'GABC', status: 'approved' as const }, isLoading: true });

    const { result } = renderHook(() => useKycStatus('G' + 'A'.repeat(55)));

    expect(result.current.data?.status).toBe('approved');
    expect(result.current.isLoading).toBe(true);
  });
});
