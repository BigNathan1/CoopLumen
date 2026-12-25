import { renderHook, act } from '@testing-library/react';
import { isConnected, isAllowed, getNetworkDetails, signTransaction } from '@stellar/freighter-api';
import { useFreighterSign } from '../useFreighterSign';

jest.mock('@stellar/freighter-api', () => ({
  isConnected: jest.fn(),
  isAllowed: jest.fn(),
  getNetworkDetails: jest.fn(),
  signTransaction: jest.fn(),
}));

describe('useFreighterSign', () => {
  const mockIsConnected = isConnected as jest.Mock;
  const mockIsAllowed = isAllowed as jest.Mock;
  const mockGetNetworkDetails = getNetworkDetails as jest.Mock;
  const mockSignTransaction = signTransaction as jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();
    mockIsConnected.mockResolvedValue({ isConnected: true });
    mockIsAllowed.mockResolvedValue({ isAllowed: true });
    mockGetNetworkDetails.mockResolvedValue({
      network: 'TESTNET',
      networkPassphrase: 'Test SDF Network ; September 2015',
    });
  });

  it('signs successfully when provided an XDR string', async () => {
    const rawXdr = 'AAAA_RAW_XDR_...';
    const signedXdr = 'AAAA_SIGNED_XDR_...';
    mockSignTransaction.mockResolvedValueOnce({ signedTxXdr: signedXdr, signerAddress: 'G...' });

    const { result } = renderHook(() => useFreighterSign(rawXdr));

    let returnedXdr;
    await act(async () => {
      returnedXdr = await result.current.sign();
    });

    expect(mockSignTransaction).toHaveBeenCalledWith(rawXdr, {
      networkPassphrase: 'Test SDF Network ; September 2015',
    });
    expect(returnedXdr).toBe(signedXdr);
    expect(result.current.error).toBeNull();
    expect(result.current.isSigning).toBe(false);
  });

  it('throws an error if Freighter is not connected', async () => {
    mockIsConnected.mockResolvedValueOnce({ isConnected: false });

    const { result } = renderHook(() => useFreighterSign('some-xdr'));

    await act(async () => {
      await expect(result.current.sign()).rejects.toThrow(
        'Freighter is not connected or installed.'
      );
    });
    expect(result.current.error?.message).toBe('Freighter is not connected or installed.');
    expect(result.current.isSigning).toBe(false);
  });

  it('throws an error if Freighter is not authorized', async () => {
    mockIsAllowed.mockResolvedValueOnce({ isAllowed: false });

    const { result } = renderHook(() => useFreighterSign('some-xdr'));

    await act(async () => {
      await expect(result.current.sign()).rejects.toThrow(
        'Freighter is not authorized for this application.'
      );
    });
    expect(result.current.error?.message).toBe('Freighter is not authorized for this application.');
  });

  it('throws an error if no XDR is provided', async () => {
    const { result } = renderHook(() => useFreighterSign());

    await act(async () => {
      await expect(result.current.sign()).rejects.toThrow('No XDR provided for signing.');
    });
  });

  it('handles user rejection or signing failure from Freighter', async () => {
    mockSignTransaction.mockResolvedValueOnce({
      signedTxXdr: '',
      signerAddress: '',
      error: { code: -1, message: 'User declined the transaction' },
    });

    const { result } = renderHook(() => useFreighterSign('some-xdr'));

    await act(async () => {
      await expect(result.current.sign()).rejects.toThrow('User declined the transaction');
    });
    expect(result.current.error?.message).toBe('User declined the transaction');
    expect(result.current.isSigning).toBe(false);
  });

  it('holds signing in pendingReview until confirmSign is called', async () => {
    mockSignTransaction.mockResolvedValueOnce({ signedTxXdr: 'SIGNED_XDR', signerAddress: 'G...' });
    const { result } = renderHook(() => useFreighterSign('REVIEW_XDR'));

    let reviewPromise!: Promise<string>;
    act(() => {
      reviewPromise = result.current.requestSign();
    });

    expect(result.current.pendingReview).toEqual({ xdr: 'REVIEW_XDR', network: 'TESTNET' });
    expect(mockSignTransaction).not.toHaveBeenCalled();

    let signed: string | undefined;
    await act(async () => {
      signed = await result.current.confirmSign();
    });

    await expect(reviewPromise).resolves.toBe('SIGNED_XDR');
    expect(signed).toBe('SIGNED_XDR');
    expect(result.current.pendingReview).toBeNull();
    expect(mockSignTransaction).toHaveBeenCalledWith('REVIEW_XDR', {
      networkPassphrase: 'Test SDF Network ; September 2015',
    });
  });

  it('rejects without opening Freighter when cancelSign is called', async () => {
    const { result } = renderHook(() => useFreighterSign('REVIEW_XDR'));

    let reviewPromise!: Promise<string>;
    act(() => {
      reviewPromise = result.current.requestSign();
    });

    act(() => {
      result.current.cancelSign();
    });

    await expect(reviewPromise).rejects.toThrow('Transaction signing was cancelled.');
    expect(result.current.pendingReview).toBeNull();
    expect(mockSignTransaction).not.toHaveBeenCalled();
  });

  it('blocks signing with a clear error when Freighter is on the wrong network', async () => {
    mockGetNetworkDetails.mockResolvedValueOnce({
      network: 'PUBLIC',
      networkPassphrase: 'Public Global Stellar Network ; September 2015',
    });

    const { result } = renderHook(() => useFreighterSign('some-xdr'));

    await act(async () => {
      await expect(result.current.sign('some-xdr', 'TESTNET')).rejects.toThrow(/Wrong network/);
    });
    expect(mockSignTransaction).not.toHaveBeenCalled();
    expect(result.current.error?.message).toMatch(/Freighter is connected to PUBLIC/);
    expect(result.current.isSigning).toBe(false);
  });
});
