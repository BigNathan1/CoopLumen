import { act, renderHook, waitFor } from '@testing-library/react';
import { SWRConfig, mutate } from 'swr';
import { signTransaction } from '@stellar/freighter-api';
import { ApiError, api } from '@/lib/api';
import {
  INSUFFICIENT_RESERVE_MESSAGE,
  formatTrustlineError,
  isInsufficientReserveError,
  useAddTrustline,
  useTrustlines,
} from '../useTrustlines';

jest.mock('@/lib/api', () => {
  const actual = jest.requireActual('@/lib/api');
  return {
    ...actual,
    api: {
      get: jest.fn(),
      post: jest.fn(),
    },
    getBaseUrl: jest.fn(() => 'http://localhost:4000'),
  };
});

jest.mock('@stellar/freighter-api', () => ({
  signTransaction: jest.fn(),
}));

jest.mock('swr', () => {
  const actual = jest.requireActual('swr');
  return {
    __esModule: true,
    ...actual,
    mutate: jest.fn(),
  };
});

const apiGetMock = api.get as jest.Mock;
const apiPostMock = api.post as jest.Mock;
const signTransactionMock = signTransaction as jest.Mock;
const mutateMock = mutate as jest.Mock;

const PUBLIC_KEY = `G${'A'.repeat(55)}`;
const ISSUER_KEY = `G${'B'.repeat(55)}`;

function wrapper({ children }: { children: React.ReactNode }) {
  return (
    <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>{children}</SWRConfig>
  );
}

beforeEach(() => {
  jest.resetAllMocks();
});

describe('useTrustlines', () => {
  it('fetches trustlines for the connected public key', async () => {
    const trustlines = [
      {
        asset_type: 'credit_alphanum4',
        asset_code: 'ECO',
        asset_issuer: ISSUER_KEY,
        balance: '150.0000000',
        limit: '10000.0000000',
      },
    ];
    apiGetMock.mockResolvedValueOnce(trustlines);

    const { result } = renderHook(() => useTrustlines(PUBLIC_KEY), { wrapper });

    await waitFor(() => expect(result.current.data).toEqual(trustlines));
    expect(apiGetMock).toHaveBeenCalledWith(`/api/v1/accounts/${PUBLIC_KEY}/trustlines`);
  });

  it('does not fetch when publicKey is null', () => {
    renderHook(() => useTrustlines(null), { wrapper });
    expect(apiGetMock).not.toHaveBeenCalled();
  });
});

describe('useAddTrustline', () => {
  it('runs build, Freighter sign, submit, and revalidates trustlines and balances', async () => {
    apiPostMock
      .mockResolvedValueOnce({ xdr: 'UNSIGNED_XDR' })
      .mockResolvedValueOnce({ hash: 'TX_HASH_123' });
    signTransactionMock.mockResolvedValueOnce({ signedTxXdr: 'SIGNED_XDR' });
    mutateMock.mockResolvedValueOnce(undefined);

    const { result } = renderHook(() => useAddTrustline());

    let hash: string | undefined;
    await act(async () => {
      hash = await result.current.addTrustline({
        accountPublicKey: PUBLIC_KEY,
        assetCode: 'ECO',
        assetIssuer: ISSUER_KEY,
        networkPassphrase: 'Test SDF Network ; September 2015',
      });
    });

    expect(hash).toBe('TX_HASH_123');
    expect(result.current.loading).toBe(false);
    expect(result.current.error).toBeNull();
    expect(apiPostMock).toHaveBeenNthCalledWith(1, '/api/v1/trustlines/build', {
      accountPublicKey: PUBLIC_KEY,
      assetCode: 'ECO',
      assetIssuer: ISSUER_KEY,
    });
    expect(signTransactionMock).toHaveBeenCalledWith('UNSIGNED_XDR', {
      networkPassphrase: 'Test SDF Network ; September 2015',
    });
    expect(apiPostMock).toHaveBeenNthCalledWith(2, '/api/v1/transactions/submit', {
      xdr: 'SIGNED_XDR',
    });
    expect(mutateMock).toHaveBeenCalledTimes(1);
    const matcher = mutateMock.mock.calls[0][0] as (key: unknown) => boolean;
    expect(matcher(`/api/v1/accounts/${PUBLIC_KEY}/trustlines`)).toBe(true);
    expect(matcher(`/api/v1/balances/${PUBLIC_KEY}`)).toBe(true);
    expect(matcher('/api/v1/communities')).toBe(false);
  });

  it('maps insufficient XLM reserve errors to the specific reserve message', async () => {
    apiPostMock.mockResolvedValueOnce({ xdr: 'UNSIGNED_XDR' }).mockRejectedValueOnce(
      new ApiError('Account balance is insufficient to cover the transaction and fees.', {
        status: 402,
        code: 'INSUFFICIENT_BALANCE',
      })
    );
    signTransactionMock.mockResolvedValueOnce({ signedTxXdr: 'SIGNED_XDR' });

    const { result } = renderHook(() => useAddTrustline());

    await act(async () => {
      await expect(
        result.current.addTrustline({
          accountPublicKey: PUBLIC_KEY,
          assetCode: 'ECO',
          assetIssuer: ISSUER_KEY,
        })
      ).rejects.toThrow(INSUFFICIENT_RESERVE_MESSAGE);
    });

    expect(result.current.error).toBe(INSUFFICIENT_RESERVE_MESSAGE);
    expect(result.current.loading).toBe(false);
  });

  it('surfaces Freighter signing rejections', async () => {
    apiPostMock.mockResolvedValueOnce({ xdr: 'UNSIGNED_XDR' });
    signTransactionMock.mockResolvedValueOnce({
      signedTxXdr: '',
      error: { message: 'User declined access' },
    });

    const { result } = renderHook(() => useAddTrustline());

    await act(async () => {
      await expect(
        result.current.addTrustline({
          accountPublicKey: PUBLIC_KEY,
          assetCode: 'ECO',
          assetIssuer: ISSUER_KEY,
        })
      ).rejects.toThrow('User declined access');
    });

    expect(result.current.error).toBe('User declined access');
  });
});

describe('reserve error helpers', () => {
  it('recognises op_low_reserve and HTTP 402 errors', () => {
    expect(
      isInsufficientReserveError(new ApiError('Horizon rejected: op_low_reserve', { status: 422 }))
    ).toBe(true);
    expect(isInsufficientReserveError(new ApiError('Payment required', { status: 402 }))).toBe(
      true
    );
    expect(isInsufficientReserveError(new Error('Network timeout'))).toBe(false);
  });

  it('formats reserve and generic errors cleanly', () => {
    expect(
      formatTrustlineError(
        new Error('Source account does not hold enough XLM to cover the claimable balance reserve.')
      )
    ).toBe(INSUFFICIENT_RESERVE_MESSAGE);
    expect(formatTrustlineError(new Error('Transaction expired'))).toBe('Transaction expired');
    expect(formatTrustlineError(null)).toBe('Could not enable this token. Please try again.');
  });
});
