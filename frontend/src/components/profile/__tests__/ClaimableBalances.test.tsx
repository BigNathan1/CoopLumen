import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { requestRaw } from '@/lib/api';
import { ClaimableBalances } from '../ClaimableBalances';

jest.mock('@/lib/api', () => {
  const actual = jest.requireActual('@/lib/api');
  return { ...actual, requestRaw: jest.fn() };
});

const mockRequestRaw = requestRaw as jest.MockedFunction<typeof requestRaw>;
const MEMBER = `G${'A'.repeat(55)}`;
const ISSUER = `G${'B'.repeat(55)}`;
const BALANCE_ID = '00000000' + 'a'.repeat(64);

describe('ClaimableBalances', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('shows a loading state while fetching claimable balances', () => {
    mockRequestRaw.mockReturnValue(new Promise(() => {}));

    render(<ClaimableBalances publicKey={MEMBER} />);
    expect(screen.getByRole('status')).toHaveTextContent('Loading claimable balances');
  });

  it('shows an error alert when fetching claimable balances fails', async () => {
    mockRequestRaw.mockRejectedValue(new Error('Horizon unavailable'));

    render(<ClaimableBalances publicKey={MEMBER} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Horizon unavailable');
  });

  it('lists claimable balances and prepares a trustline+claim transaction on click', async () => {
    const onClaimXdr = jest.fn().mockResolvedValue(undefined);
    mockRequestRaw
      .mockResolvedValueOnce({
        data: [
          {
            id: BALANCE_ID,
            assetCode: 'COOP',
            assetIssuer: ISSUER,
            amount: '25.0000000',
          },
        ],
      })
      .mockResolvedValueOnce({ data: { xdr: 'claim-with-trustline-xdr' } });

    render(<ClaimableBalances publicKey={MEMBER} onClaimXdr={onClaimXdr} />);

    expect(await screen.findByText('25.0000000 COOP')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Claim' }));

    await waitFor(() => {
      expect(screen.getByText('Claim transaction ready for 25.0000000 COOP.')).toBeInTheDocument();
    });
    expect(onClaimXdr).toHaveBeenCalledWith('claim-with-trustline-xdr', {
      id: BALANCE_ID,
      assetCode: 'COOP',
      assetIssuer: ISSUER,
      amount: '25.0000000',
    });
  });
});
