import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { TokenAirdropForm } from '@/components/tokens/TokenAirdropForm';
import { useCommunityMembers } from '@/hooks/useCommunityMembers';
import { useEstimateFee } from '@/hooks/useEstimateFee';
import { useFreighterSign } from '@/hooks/useFreighterSign';
import { useMemberships } from '@/hooks/useMemberships';
import type { Token } from '@/hooks/useTokens';
import { useWallet } from '@/hooks/useWallet';
import { ApiError, api } from '@/lib/api';

jest.mock('@/hooks/useWallet', () => ({ useWallet: jest.fn() }));
jest.mock('@/hooks/useMemberships', () => ({ useMemberships: jest.fn() }));
jest.mock('@/hooks/useCommunityMembers', () => ({ useCommunityMembers: jest.fn() }));
jest.mock('@/hooks/useEstimateFee', () => ({ useEstimateFee: jest.fn() }));
jest.mock('@/hooks/useFreighterSign', () => ({ useFreighterSign: jest.fn() }));
jest.mock('swr', () => ({
  __esModule: true,
  mutate: jest.fn().mockResolvedValue(undefined),
}));

const mockUseWallet = useWallet as jest.MockedFunction<typeof useWallet>;
const mockUseMemberships = useMemberships as jest.MockedFunction<typeof useMemberships>;
const mockUseCommunityMembers = useCommunityMembers as jest.MockedFunction<
  typeof useCommunityMembers
>;
const mockUseEstimateFee = useEstimateFee as jest.MockedFunction<typeof useEstimateFee>;
const mockUseFreighterSign = useFreighterSign as jest.MockedFunction<typeof useFreighterSign>;

const COMMUNITY_ID = '11111111-1111-4111-8111-111111111111';
const ISSUER = 'G' + 'A'.repeat(55);
const MEMBER_1 = 'G' + 'B'.repeat(55);
const MEMBER_2 = 'G' + 'C'.repeat(55);
const MEMBER_3 = 'G' + 'D'.repeat(55);

const TOKEN: Token = {
  id: 'tok-1',
  community_id: COMMUNITY_ID,
  asset_code: 'COOP',
  asset_issuer: ISSUER,
  distributor_address: 'G' + 'E'.repeat(55),
  total_supply: '10000',
  name: 'Coop Token',
  description: null,
  icon_url: null,
  decimals: 7,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

function setupRole(role: 'admin' | 'treasurer' | 'member' | 'observer' | null, connected = true) {
  mockUseWallet.mockReturnValue({
    publicKey: connected ? ISSUER : null,
    connected,
    networkMismatch: false,
    expectedNetwork: 'TESTNET',
  } as ReturnType<typeof useWallet>);

  mockUseMemberships.mockReturnValue({
    data: role
      ? [
          {
            communityId: COMMUNITY_ID,
            communityName: 'Tech Coop',
            assetCode: 'COOP',
            role,
            joinedAt: '2026-01-01T00:00:00Z',
          },
        ]
      : [],
    error: undefined,
    isLoading: false,
  } as unknown as ReturnType<typeof useMemberships>);
}

describe('TokenAirdropForm', () => {
  const signMock = jest.fn();

  beforeEach(() => {
    jest.resetAllMocks();
    setupRole('treasurer');
    mockUseCommunityMembers.mockReturnValue({
      data: [
        { stellar_address: MEMBER_1, role: 'member', joined_at: '2026-01-01T00:00:00Z' },
        { stellar_address: MEMBER_2, role: 'member', joined_at: '2026-01-02T00:00:00Z' },
        { stellar_address: MEMBER_3, role: 'treasurer', joined_at: '2026-01-03T00:00:00Z' },
      ],
      error: undefined,
      isLoading: false,
    } as ReturnType<typeof useCommunityMembers>);
    mockUseEstimateFee.mockReturnValue({
      estimatedFee: '300',
      isLoading: false,
      isValidating: false,
      error: undefined,
    });
    signMock.mockResolvedValue('signed-airdrop-xdr');
    mockUseFreighterSign.mockReturnValue({
      sign: signMock,
      requestSign: jest.fn(),
      confirmSign: jest.fn(),
      cancelSign: jest.fn(),
      pendingReview: null,
      isSigning: false,
      error: null,
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('is hidden for regular members', () => {
    setupRole('member');
    const { container } = render(<TokenAirdropForm communityId={COMMUNITY_ID} token={TOKEN} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('is hidden when wallet is disconnected', () => {
    setupRole('treasurer', false);
    const { container } = render(<TokenAirdropForm communityId={COMMUNITY_ID} token={TOKEN} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('is visible for admins and treasurers and calculates decimal-safe total preview', () => {
    setupRole('admin');
    render(<TokenAirdropForm communityId={COMMUNITY_ID} token={TOKEN} />);

    expect(screen.getByText('Airdrop COOP to all members')).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
    expect(screen.getByText('0.00003 XLM')).toBeInTheDocument();

    // 0.1 * 3 in IEEE-754 floating point would be 0.30000000000000004
    fireEvent.change(screen.getByLabelText('Amount per member'), { target: { value: '0.1' } });
    expect(screen.getByText('0.3 COOP')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Amount per member'), {
      target: { value: '0.0000001' },
    });
    expect(screen.getByText('0.0000003 COOP')).toBeInTheDocument();
  });

  it('shows a loading state while members are loading', () => {
    mockUseCommunityMembers.mockReturnValue({
      data: undefined,
      error: undefined,
      isLoading: true,
    } as ReturnType<typeof useCommunityMembers>);

    render(<TokenAirdropForm communityId={COMMUNITY_ID} token={TOKEN} />);
    expect(screen.getByText('Loading community members…')).toHaveAttribute('role', 'status');
    expect(screen.getByRole('button', { name: 'Airdrop COOP' })).toBeDisabled();
  });

  it('shows a loading state while Freighter is signing', () => {
    mockUseFreighterSign.mockReturnValue({
      sign: signMock,
      requestSign: jest.fn(),
      confirmSign: jest.fn(),
      cancelSign: jest.fn(),
      pendingReview: null,
      isSigning: true,
      error: null,
    });

    render(<TokenAirdropForm communityId={COMMUNITY_ID} token={TOKEN} />);
    expect(screen.getByRole('button', { name: /Airdropping…/ })).toBeDisabled();
  });

  it('builds unsigned XDR, signs via Freighter, submits, and shows txHash', async () => {
    const postSpy = jest
      .spyOn(api, 'post')
      .mockResolvedValueOnce({ xdr: 'unsigned-airdrop-xdr', recipientCount: 3, amount: '25' })
      .mockResolvedValueOnce({ txHash: 'abc123txhash' });

    render(<TokenAirdropForm communityId={COMMUNITY_ID} token={TOKEN} />);

    fireEvent.change(screen.getByLabelText('Amount per member'), { target: { value: '25' } });
    fireEvent.change(screen.getByLabelText('Memo (optional)'), {
      target: { value: 'Q1 grant' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Airdrop COOP' }));

    await waitFor(() => expect(screen.getByText('Airdrop submitted')).toBeInTheDocument());
    expect(screen.getByText('abc123txhash')).toBeInTheDocument();

    expect(postSpy).toHaveBeenNthCalledWith(1, '/api/v1/tokens/build-airdrop', {
      communityId: COMMUNITY_ID,
      issuerPublicKey: ISSUER,
      amount: '25',
      memo: 'Q1 grant',
    });
    expect(signMock).toHaveBeenCalledWith('unsigned-airdrop-xdr');
    expect(postSpy).toHaveBeenNthCalledWith(2, '/api/v1/tokens/submit', {
      signedXdr: 'signed-airdrop-xdr',
      refreshSupply: { assetCode: 'COOP', assetIssuer: ISSUER },
    });
  });

  it('displays clear missing trustline messaging with the API-returned member list', async () => {
    jest.spyOn(api, 'post').mockRejectedValueOnce(
      new ApiError('Some members lack a trustline for COOP.', {
        status: 422,
        meta: { missingTrustlines: [MEMBER_1, MEMBER_2] },
      })
    );

    render(<TokenAirdropForm communityId={COMMUNITY_ID} token={TOKEN} />);
    fireEvent.change(screen.getByLabelText('Amount per member'), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Airdrop COOP' }));

    await waitFor(() => expect(screen.getByText('Members missing trustline')).toBeInTheDocument());
    expect(screen.getByTitle(MEMBER_1)).toBeInTheDocument();
    expect(screen.getByTitle(MEMBER_2)).toBeInTheDocument();
    expect(signMock).not.toHaveBeenCalled();
  });

  it('shows an error alert when signing or submission fails', async () => {
    jest
      .spyOn(api, 'post')
      .mockResolvedValueOnce({ xdr: 'unsigned-airdrop-xdr', recipientCount: 3, amount: '10' });
    signMock.mockRejectedValueOnce(new Error('User rejected transaction'));

    render(<TokenAirdropForm communityId={COMMUNITY_ID} token={TOKEN} />);
    fireEvent.change(screen.getByLabelText('Amount per member'), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Airdrop COOP' }));

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('User rejected transaction')
    );
  });
});
