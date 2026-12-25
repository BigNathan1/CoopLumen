import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { TreasurySignersManager } from '../TreasurySignersManager';
import * as accountHook from '@/hooks/useAccountDetails';
import { api } from '@/lib/api';

jest.mock('@/lib/api', () => ({
  api: {
    post: jest.fn(),
  },
}));

const mockSign = jest.fn();
jest.mock('@/hooks/useFreighterSign', () => ({
  useFreighterSign: () => ({ sign: mockSign, isSigning: false, error: null }),
}));

const mockPost = api.post as jest.Mock;
const MASTER = 'G' + 'A'.repeat(55);
const SIGNER_1 = 'G' + 'B'.repeat(55);
const SIGNER_2 = 'G' + 'C'.repeat(55);

type AccountReturn = ReturnType<typeof accountHook.useAccountDetails>;

function mockAccount(value: Partial<AccountReturn>) {
  return jest.spyOn(accountHook, 'useAccountDetails').mockReturnValue(value as AccountReturn);
}

const multiSigAccount = {
  id: MASTER,
  account_id: MASTER,
  balances: [],
  signers: [
    { key: MASTER, weight: 1, type: 'ed25519_public_key' },
    { key: SIGNER_1, weight: 1, type: 'ed25519_public_key' },
  ],
  thresholds: { low_threshold: 1, med_threshold: 2, high_threshold: 2 },
};

describe('TreasurySignersManager', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('shows a loading skeleton while account signers are loading', () => {
    mockAccount({ data: undefined, isLoading: true, error: undefined });
    render(<TreasurySignersManager communityId="comm-1" accountPublicKey={MASTER} />);

    expect(screen.getByRole('status')).toHaveTextContent('Loading signers');
  });

  it('shows an error alert when account signers fail to load', () => {
    mockAccount({
      data: undefined,
      isLoading: false,
      error: new Error('Horizon unavailable'),
    });
    render(<TreasurySignersManager communityId="comm-1" accountPublicKey={MASTER} />);

    expect(screen.getByRole('alert')).toHaveTextContent('Horizon unavailable');
  });

  it('routes a multisig signer update through the multisig approval flow on success', async () => {
    mockAccount({ data: multiSigAccount, isLoading: false, error: undefined });
    mockPost
      .mockResolvedValueOnce({ xdr: 'UNSIGNED_XDR', requiresMultisig: true, totalWeight: 3 })
      .mockResolvedValueOnce({ id: 'req-1' });

    render(<TreasurySignersManager communityId="comm-1" accountPublicKey={MASTER} />);

    fireEvent.change(screen.getByLabelText('Add signer public key'), {
      target: { value: SIGNER_2 },
    });
    fireEvent.change(screen.getByLabelText('Weight'), { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Propose signer update' }));

    await waitFor(() =>
      expect(screen.getByText('Submitted signer update to multisig approvals.')).toBeInTheDocument()
    );

    expect(mockPost).toHaveBeenNthCalledWith(1, '/api/v1/multisig/community/comm-1/signers/build', {
      accountPublicKey: MASTER,
      addSigners: [{ publicKey: SIGNER_2, weight: 1 }],
    });
    expect(mockPost).toHaveBeenNthCalledWith(2, '/api/v1/multisig/community/comm-1', {
      action: 'signer_update',
      title: 'Update treasury signers and thresholds',
      transaction_xdr: 'UNSIGNED_XDR',
      payload: {
        addSigners: [{ publicKey: SIGNER_2, weight: 1 }],
      },
    });
  });

  it('signs and submits the update directly when the treasury is single-signer', async () => {
    const refresh = jest.fn();
    mockAccount({
      data: {
        ...multiSigAccount,
        signers: [{ key: MASTER, weight: 1, type: 'ed25519_public_key' }],
        thresholds: { low_threshold: 0, med_threshold: 0, high_threshold: 0 },
      },
      isLoading: false,
      error: undefined,
      mutate: refresh,
    });
    mockSign.mockResolvedValueOnce('SIGNED_XDR');
    mockPost
      .mockResolvedValueOnce({ xdr: 'UNSIGNED_XDR', requiresMultisig: false, totalWeight: 2 })
      .mockResolvedValueOnce({ txHash: 'abcdef0123456789' });

    render(<TreasurySignersManager communityId="comm-1" accountPublicKey={MASTER} />);

    fireEvent.change(screen.getByLabelText('Add signer public key'), {
      target: { value: SIGNER_2 },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Propose signer update' }));

    await waitFor(() =>
      expect(screen.getByText(/Signer update submitted \(transaction abcdef01/)).toBeInTheDocument()
    );
    expect(mockSign).toHaveBeenCalledWith('UNSIGNED_XDR');
    expect(mockPost).toHaveBeenNthCalledWith(2, '/api/v1/tokens/submit', {
      signedXdr: 'SIGNED_XDR',
    });
    expect(refresh).toHaveBeenCalled();
  });

  it('shows an error and submits nothing when the wallet rejects signing', async () => {
    mockAccount({
      data: {
        ...multiSigAccount,
        signers: [{ key: MASTER, weight: 1, type: 'ed25519_public_key' }],
        thresholds: { low_threshold: 0, med_threshold: 0, high_threshold: 0 },
      },
      isLoading: false,
      error: undefined,
    });
    mockSign.mockRejectedValueOnce(new Error('User declined'));
    mockPost.mockResolvedValueOnce({
      xdr: 'UNSIGNED_XDR',
      requiresMultisig: false,
      totalWeight: 2,
    });

    render(<TreasurySignersManager communityId="comm-1" accountPublicKey={MASTER} />);

    fireEvent.change(screen.getByLabelText('Add signer public key'), {
      target: { value: SIGNER_2 },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Propose signer update' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('User declined');
    expect(mockPost).toHaveBeenCalledTimes(1);
  });

  it('blocks a threshold update or signer removal that would lock out the treasury', async () => {
    mockAccount({ data: multiSigAccount, isLoading: false, error: undefined });

    render(<TreasurySignersManager communityId="comm-1" accountPublicKey={MASTER} />);

    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/lock the treasury account/i);
    expect(mockPost).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('High threshold'), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Propose signer update' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /Thresholds cannot exceed total signer weight \(2\)/i
    );
    expect(mockPost).not.toHaveBeenCalled();
  });
});
