import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { TreasuryApprovals } from '../TreasuryApprovals';
import type { MultiSigRequest } from '@/hooks/useMultiSig';

const COMMUNITY = 'comm-1';
const TREASURER = 'G' + 'T'.repeat(55);

const request: MultiSigRequest = {
  id: 'req-1',
  community_id: COMMUNITY,
  proposer_address: 'G' + 'P'.repeat(55),
  action: 'payment',
  title: 'Pay the well contractor',
  description: null,
  payload: {},
  transaction_xdr: 'STORED_XDR',
  required_signatures: 2,
  current_signatures: 1,
  status: 'pending',
  stellar_tx_hash: null,
  rejection_reason: null,
  expires_at: null,
  executed_at: null,
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
  approvals: [{ signer_address: 'G' + 'P'.repeat(55), approved_at: '2026-01-01T01:00:00Z' }],
};

let wallet = { publicKey: TREASURER as string | null, connected: true, networkMismatch: false };
let role: string | null = 'treasurer';
let requests: MultiSigRequest[] = [request];
const approveRequest = jest.fn().mockResolvedValue(request);
const useMultiSigMock = jest.fn();

jest.mock('@/hooks/useWallet', () => ({
  useWallet: () => ({ ...wallet, expectedNetwork: 'TESTNET' }),
}));

jest.mock('@/hooks/useMemberships', () => ({
  useMemberships: () => ({
    data: role ? [{ communityId: COMMUNITY, role }] : [],
  }),
}));

jest.mock('@/hooks/useFreighterSign', () => ({
  useFreighterSign: () => ({
    sign: jest.fn().mockResolvedValue('SIGNED_XDR'),
    isSigning: false,
    error: null,
  }),
}));

jest.mock('@/hooks/useMultiSig', () => ({
  useMultiSig: (...args: unknown[]) => {
    useMultiSigMock(...args);
    return {
      requests,
      isLoading: false,
      error: undefined,
      mutate: jest.fn(),
      approveRequest,
      rejectRequest: jest.fn(),
      executeRequest: jest.fn(),
    };
  },
  useMultiSigRequest: (id: string | null) => ({
    request: id ? (requests.find((r) => r.id === id) ?? null) : null,
    error: undefined,
    isLoading: false,
    mutate: jest.fn(),
  }),
}));

beforeEach(() => {
  wallet = { publicKey: TREASURER, connected: true, networkMismatch: false };
  role = 'treasurer';
  requests = [request];
  approveRequest.mockClear();
  useMultiSigMock.mockClear();
});

function openRequest() {
  fireEvent.click(screen.getByRole('button', { name: /Pay the well contractor/i }));
}

describe('TreasuryApprovals', () => {
  it('lets a treasurer approve by signing in Freighter', async () => {
    render(<TreasuryApprovals communityId={COMMUNITY} />);
    openRequest();

    fireEvent.click(screen.getByRole('button', { name: /Approve & Sign/i }));

    await waitFor(() => expect(approveRequest).toHaveBeenCalledWith('req-1', 'SIGNED_XDR'));
  });

  it('shows requests read-only to plain members', () => {
    role = 'member';
    render(<TreasuryApprovals communityId={COMMUNITY} />);
    openRequest();

    expect(
      screen.getByText('Only community admins and treasurers can sign treasury requests.')
    ).toBeInTheDocument();
    expect(screen.getByText('Pay the well contractor', { selector: 'h2' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Approve & Sign/i })).not.toBeInTheDocument();
  });

  it('asks visitors to connect a wallet', () => {
    wallet = { publicKey: null, connected: false, networkMismatch: false };
    role = null;
    render(<TreasuryApprovals communityId={COMMUNITY} />);

    expect(screen.getByText('Connect your wallet to sign treasury requests.')).toBeInTheDocument();
  });

  it('blocks signing when Freighter is on the wrong network', () => {
    wallet = { publicKey: TREASURER, connected: true, networkMismatch: true };
    render(<TreasuryApprovals communityId={COMMUNITY} />);
    openRequest();

    expect(screen.getByText(/Switch Freighter to TESTNET/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Approve & Sign/i })).not.toBeInTheDocument();
  });

  it('filters by status, starting with requests awaiting signatures', () => {
    render(<TreasuryApprovals communityId={COMMUNITY} />);
    expect(useMultiSigMock).toHaveBeenLastCalledWith(COMMUNITY, { status: 'pending' });

    fireEvent.click(screen.getByRole('button', { name: 'Ready to execute' }));
    expect(useMultiSigMock).toHaveBeenLastCalledWith(COMMUNITY, { status: 'approved' });

    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    expect(useMultiSigMock).toHaveBeenLastCalledWith(COMMUNITY, {});
    expect(screen.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('shows an empty state when there are no requests', () => {
    requests = [];
    render(<TreasuryApprovals communityId={COMMUNITY} />);

    expect(screen.getByText('No requests here')).toBeInTheDocument();
  });
});
