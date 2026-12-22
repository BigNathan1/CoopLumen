import { renderHook, act } from '@testing-library/react';
import { api } from '@/lib/api';
import { shouldUseSponsoredReserve, useTrustline } from '../useTrustline';

const mockSignTransaction = jest.fn();

jest.mock('@/lib/api', () => ({
  api: {
    post: jest.fn(),
  },
}));

jest.mock('@stellar/freighter-api', () => ({
  signTransaction: (...args: unknown[]) => mockSignTransaction(...args),
}));

const mockPost = api.post as jest.Mock;
const COMMUNITY_ID = '11111111-1111-4111-8111-111111111111';
const MEMBER = 'G' + 'A'.repeat(55);
const ISSUER = 'G' + 'B'.repeat(55);

describe('useTrustline', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockSignTransaction.mockResolvedValue({ signedTxXdr: 'SIGNED_XDR' });
  });

  it('detects when XLM balance is too low to self-fund a trustline reserve', () => {
    expect(shouldUseSponsoredReserve(undefined)).toBe(true);
    expect(shouldUseSponsoredReserve([{ asset_type: 'native', balance: '0.0000000' }])).toBe(true);
    expect(shouldUseSponsoredReserve([{ asset_type: 'native', balance: '0.9' }])).toBe(true);
    expect(shouldUseSponsoredReserve([{ asset_type: 'native', balance: '1.0' }])).toBe(false);
    expect(shouldUseSponsoredReserve([{ asset_type: 'native', balance: '25.0000000' }])).toBe(
      false
    );
  });

  it('uses /api/v1/trustlines/build-sponsored when the member has insufficient XLM', async () => {
    mockPost
      .mockResolvedValueOnce({ xdr: 'SPONSORED_XDR' })
      .mockResolvedValueOnce({ txHash: 'tx-sponsored-1' });

    const { result } = renderHook(() => useTrustline());

    let output;
    await act(async () => {
      output = await result.current.addTrustline({
        communityId: COMMUNITY_ID,
        accountPublicKey: MEMBER,
        assetCode: 'COOP',
        assetIssuer: ISSUER,
        balances: [{ asset_type: 'native', balance: '0.2' }],
      });
    });

    expect(mockPost).toHaveBeenNthCalledWith(1, '/api/v1/trustlines/build-sponsored', {
      communityId: COMMUNITY_ID,
      accountPublicKey: MEMBER,
      assetCode: 'COOP',
      assetIssuer: ISSUER,
    });
    expect(mockSignTransaction).toHaveBeenCalledWith('SPONSORED_XDR');
    expect(mockPost).toHaveBeenNthCalledWith(2, '/api/v1/tokens/submit', {
      signedXdr: 'SIGNED_XDR',
    });
    expect(output).toEqual({ txHash: 'tx-sponsored-1', sponsored: true });
  });

  it('uses /api/v1/tokens/build-trustline when the member holds enough XLM', async () => {
    mockPost
      .mockResolvedValueOnce({ xdr: 'UNSIGNED_XDR' })
      .mockResolvedValueOnce({ txHash: 'tx-self-1' });

    const { result } = renderHook(() => useTrustline());

    let output;
    await act(async () => {
      output = await result.current.addTrustline({
        communityId: COMMUNITY_ID,
        accountPublicKey: MEMBER,
        assetCode: 'COOP',
        assetIssuer: ISSUER,
        balances: [{ asset_type: 'native', balance: '10.0000000' }],
      });
    });

    expect(mockPost).toHaveBeenNthCalledWith(1, '/api/v1/tokens/build-trustline', {
      accountPublicKey: MEMBER,
      assetCode: 'COOP',
      assetIssuer: ISSUER,
    });
    expect(output).toEqual({ txHash: 'tx-self-1', sponsored: false });
  });
});
