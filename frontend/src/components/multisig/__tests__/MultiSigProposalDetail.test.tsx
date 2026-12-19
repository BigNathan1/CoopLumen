import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MultiSigProposalDetail } from '../MultiSigProposalDetail';
import type { MultiSigRequest } from '@/hooks/useMultiSig';

const mockSign = jest.fn();
jest.mock('@/hooks/useFreighterSign', () => ({
  useFreighterSign: () => ({ sign: mockSign, isSigning: false, error: null }),
}));

beforeEach(() => {
  mockSign.mockReset();
});

const mockRequest: MultiSigRequest = {
  id: 'req-101',
  community_id: 'comm-1',
  proposer_address: 'G' + 'A'.repeat(55),
  action: 'payment',
  title: 'Community Fund Disbursement',
  description: 'Disburse funds for local project',
  payload: { recipient: 'G' + 'B'.repeat(55), amount: '500' },
  transaction_xdr: null,
  required_signatures: 3,
  current_signatures: 2,
  status: 'pending',
  stellar_tx_hash: null,
  rejection_reason: null,
  expires_at: '2026-12-31T00:00:00.000Z',
  executed_at: null,
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
  signers: [
    {
      address: 'G' + 'A'.repeat(55),
      role: 'Admin',
      signed: true,
      signed_at: '2026-01-01T12:00:00.000Z',
    },
    {
      address: 'G' + 'C'.repeat(55),
      role: 'Member',
      signed: false,
      signed_at: null,
    },
  ],
};

describe('MultiSigProposalDetail', () => {
  it('renders proposal details correctly', () => {
    render(<MultiSigProposalDetail request={mockRequest} />);

    expect(screen.getByText('Community Fund Disbursement')).toBeInTheDocument();
    expect(screen.getByText('Disburse funds for local project')).toBeInTheDocument();
    expect(screen.getByText('Payment')).toBeInTheDocument();
    expect(screen.getByText('PENDING')).toBeInTheDocument();
    expect(screen.getByText('2 of 3 signatures')).toBeInTheDocument();
  });

  it('renders list of signers', () => {
    render(<MultiSigProposalDetail request={mockRequest} />);

    expect(screen.getByText('Signers (2)')).toBeInTheDocument();
    expect(screen.getByText('Signed')).toBeInTheDocument();
    expect(screen.getByText('Pending')).toBeInTheDocument();
  });

  it('handles approve action', async () => {
    const onApprove = jest.fn().mockResolvedValue(undefined);
    render(
      <MultiSigProposalDetail
        request={mockRequest}
        onApprove={onApprove}
        userAddress={'G' + 'C'.repeat(55)}
      />
    );

    const approveBtn = screen.getByRole('button', { name: /Approve & Sign/i });
    fireEvent.click(approveBtn);

    await waitFor(() => {
      expect(onApprove).toHaveBeenCalledTimes(1);
    });
  });

  it('handles reject action with form input', async () => {
    const onReject = jest.fn().mockResolvedValue(undefined);
    render(<MultiSigProposalDetail request={mockRequest} onReject={onReject} />);

    const rejectBtn = screen.getByRole('button', { name: /^Reject$/i });
    fireEvent.click(rejectBtn);

    const input = screen.getByPlaceholderText(/Enter reason.../i);
    fireEvent.change(input, { target: { value: 'Invalid disbursement terms' } });

    const confirmBtn = screen.getByRole('button', { name: /Confirm Rejection/i });
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(onReject).toHaveBeenCalledWith('Invalid disbursement terms');
    });
  });

  it('executes an approved proposal by submitting it, without asking for a hash', async () => {
    const onExecute = jest.fn().mockResolvedValue(undefined);
    render(
      <MultiSigProposalDetail
        request={{ ...mockRequest, status: 'approved', current_signatures: 3 }}
        onExecute={onExecute}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /Execute Proposal/i }));

    await waitFor(() => expect(onExecute).toHaveBeenCalledWith());
  });

  it('records a transaction that was already submitted elsewhere', async () => {
    const onExecute = jest.fn().mockResolvedValue(undefined);
    render(
      <MultiSigProposalDetail
        request={{ ...mockRequest, status: 'approved', current_signatures: 3 }}
        onExecute={onExecute}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /Record Submitted Transaction/i }));
    fireEvent.change(screen.getByPlaceholderText(/Enter Stellar TX Hash.../i), {
      target: { value: ' hash_xyz_123 ' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^Record Transaction$/i }));

    await waitFor(() => expect(onExecute).toHaveBeenCalledWith('hash_xyz_123'));
  });

  describe('Freighter signing', () => {
    const withTx: MultiSigRequest = {
      ...mockRequest,
      transaction_xdr: 'STORED_XDR',
      signers: undefined,
      approvals: [{ signer_address: 'G' + 'A'.repeat(55), approved_at: '2026-01-01T12:00:00Z' }],
    };
    const cosigner = 'G' + 'C'.repeat(55);

    it('signs the stored transaction and approves with the signed envelope', async () => {
      mockSign.mockResolvedValue('SIGNED_XDR');
      const onApprove = jest.fn().mockResolvedValue(undefined);
      render(
        <MultiSigProposalDetail request={withTx} onApprove={onApprove} userAddress={cosigner} />
      );

      fireEvent.click(screen.getByRole('button', { name: /Approve & Sign/i }));

      await waitFor(() => expect(onApprove).toHaveBeenCalledWith('SIGNED_XDR'));
      expect(mockSign).toHaveBeenCalledWith('STORED_XDR');
    });

    it('does not open the wallet for a request without a transaction', async () => {
      const onApprove = jest.fn().mockResolvedValue(undefined);
      render(
        <MultiSigProposalDetail
          request={{ ...withTx, transaction_xdr: null }}
          onApprove={onApprove}
          userAddress={cosigner}
        />
      );

      fireEvent.click(screen.getByRole('button', { name: /Approve & Sign/i }));

      await waitFor(() => expect(onApprove).toHaveBeenCalledWith());
      expect(mockSign).not.toHaveBeenCalled();
    });

    it('shows the wallet error and does not approve when signing fails', async () => {
      mockSign.mockRejectedValue(new Error('User declined access'));
      const onApprove = jest.fn();
      render(
        <MultiSigProposalDetail request={withTx} onApprove={onApprove} userAddress={cosigner} />
      );

      fireEvent.click(screen.getByRole('button', { name: /Approve & Sign/i }));

      expect(await screen.findByText('User declined access')).toBeInTheDocument();
      expect(onApprove).not.toHaveBeenCalled();
    });

    it('shows the API error when the approval is refused', async () => {
      mockSign.mockResolvedValue('SIGNED_XDR');
      const onApprove = jest
        .fn()
        .mockRejectedValue(new Error('Only community admins and treasurers can approve requests'));
      render(
        <MultiSigProposalDetail request={withTx} onApprove={onApprove} userAddress={cosigner} />
      );

      fireEvent.click(screen.getByRole('button', { name: /Approve & Sign/i }));

      expect(
        await screen.findByText('Only community admins and treasurers can approve requests')
      ).toBeInTheDocument();
    });

    it('marks the request as already signed from the approvals list', () => {
      render(
        <MultiSigProposalDetail
          request={withTx}
          onApprove={jest.fn()}
          userAddress={'G' + 'A'.repeat(55)}
        />
      );

      expect(screen.getByRole('button', { name: /Already Signed/i })).toBeDisabled();
      expect(screen.getByText('Signers (1)')).toBeInTheDocument();
    });
  });

  it('lets the proposer withdraw instead of reject', async () => {
    const onReject = jest.fn().mockResolvedValue(undefined);
    render(
      <MultiSigProposalDetail
        request={mockRequest}
        onReject={onReject}
        userAddress={mockRequest.proposer_address}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /^Withdraw$/i }));
    fireEvent.click(screen.getByRole('button', { name: /Confirm Withdrawal/i }));

    await waitFor(() => expect(onReject).toHaveBeenCalledWith(undefined));
  });
});
