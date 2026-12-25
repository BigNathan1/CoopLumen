import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ProfileOverview } from '@/components/profile/ProfileOverview';
import { useBalances, type Balance } from '@/hooks/useBalances';
import { useKycStatus } from '@/hooks/useKycStatus';
import { useMemberships, type Membership } from '@/hooks/useMemberships';
import { useAddTrustline, useTrustlines } from '@/hooks/useTrustlines';
import { useWallet } from '@/hooks/useWallet';
import { useXlmPrice } from '@/hooks/useXlmPrice';

jest.mock('@/hooks/useWallet');
jest.mock('@/hooks/useBalances');
jest.mock('@/hooks/useMemberships');
jest.mock('@/hooks/useKycStatus');
jest.mock('@/components/profile/ClaimableBalances', () => ({
  ClaimableBalances: () => null,
}));
jest.mock('@worldcoin/idkit', () => ({
  VerificationLevel: { Orb: 'orb', Device: 'device' },
  IDKitWidget: ({
    children,
  }: {
    children?: ({ open }: { open: () => void }) => import('react').ReactNode;
  }) => (children ? children({ open: jest.fn() }) : null),
}));
jest.mock('@/hooks/useTrustlines', () => ({
  ...jest.requireActual('@/hooks/useTrustlines'),
  useTrustlines: jest.fn(),
  useAddTrustline: jest.fn(),
}));
// Only the price hook is stubbed; `toUsdEquivalent` stays real so the test
// asserts on the same formatting the component uses.
jest.mock('@/hooks/useXlmPrice', () => ({
  ...jest.requireActual('@/hooks/useXlmPrice'),
  useXlmPrice: jest.fn(),
}));

const mockUseWallet = useWallet as jest.Mock;
const mockUseBalances = useBalances as jest.Mock;
const mockUseMemberships = useMemberships as jest.Mock;
const mockUseKycStatus = useKycStatus as jest.Mock;
const mockUseTrustlines = useTrustlines as jest.Mock;
const mockUseAddTrustline = useAddTrustline as jest.Mock;
const mockUseXlmPrice = useXlmPrice as jest.Mock;

const PUBLIC_KEY = `G${'A'.repeat(55)}`;
const ECO_ISSUER = `G${'B'.repeat(55)}`;
const LOAN_ISSUER = `G${'C'.repeat(55)}`;

const BALANCES: Balance[] = [
  { asset_type: 'native', balance: '100.0000000' },
  { asset_type: 'credit_alphanum4', asset_code: 'ECO', asset_issuer: ECO_ISSUER, balance: '250.5' },
];

const MEMBERSHIPS: Membership[] = [
  {
    communityId: 'community-1',
    communityName: 'Eco Coop',
    assetCode: 'ECO',
    assetIssuer: ECO_ISSUER,
    role: 'admin',
    joinedAt: '2026-01-15T00:00:00.000Z',
  },
  {
    communityId: 'community-2',
    communityName: 'Loan Circle',
    assetCode: 'LOAN',
    assetIssuer: LOAN_ISSUER,
    role: 'observer',
    joinedAt: '2026-02-01T00:00:00.000Z',
  },
];

function mockWallet(overrides: Partial<ReturnType<typeof useWallet>> = {}) {
  mockUseWallet.mockReturnValue({
    publicKey: null,
    connected: false,
    connecting: false,
    error: null,
    network: null,
    networkPassphrase: null,
    expectedNetwork: 'TESTNET',
    networkMismatch: false,
    connect: jest.fn(),
    disconnect: jest.fn(),
    ...overrides,
  });
}

function mockBalances(overrides: Partial<ReturnType<typeof useBalances>> = {}) {
  mockUseBalances.mockReturnValue({
    data: undefined,
    error: undefined,
    isLoading: false,
    isValidating: false,
    mutate: jest.fn(),
    ...overrides,
  });
}

function mockMemberships(overrides: Partial<ReturnType<typeof useMemberships>> = {}) {
  mockUseMemberships.mockReturnValue({
    data: undefined,
    error: undefined,
    isLoading: false,
    isValidating: false,
    mutate: jest.fn(),
    ...overrides,
  });
}

beforeEach(() => {
  jest.resetAllMocks();
  mockWallet();
  mockBalances();
  mockMemberships();
  mockUseTrustlines.mockReturnValue({
    data: undefined,
    error: undefined,
    isLoading: false,
    isValidating: false,
    mutate: jest.fn(),
  });
  mockUseAddTrustline.mockReturnValue({
    addTrustline: jest.fn(),
    loading: false,
    error: null,
    clearError: jest.fn(),
  });
  mockUseKycStatus.mockReturnValue({ data: undefined, error: undefined });
  mockUseXlmPrice.mockReturnValue({ data: undefined, error: undefined });
});

describe('ProfileOverview', () => {
  it('prompts to connect when no wallet is connected', async () => {
    const connect = jest.fn();
    mockWallet({ connect });
    render(<ProfileOverview />);

    expect(screen.getByRole('heading', { level: 1, name: 'Your profile' })).toBeInTheDocument();
    expect(screen.getByText('No wallet connected')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Connect wallet' }));
    expect(connect).toHaveBeenCalledTimes(1);
  });

  it('shows the connected address and its network', () => {
    mockWallet({ connected: true, publicKey: PUBLIC_KEY, network: 'TESTNET' });
    mockBalances({ data: [] });
    mockMemberships({ data: [] });
    render(<ProfileOverview />);

    expect(screen.getByTitle(PUBLIC_KEY)).toHaveTextContent('GAAAAA...AAAAAA');
    expect(screen.getByLabelText('Stellar network: TESTNET')).toBeInTheDocument();
  });

  it('shows the USD equivalent beside a native XLM balance', () => {
    mockWallet({ connected: true, publicKey: PUBLIC_KEY, network: 'TESTNET' });
    mockBalances({ data: BALANCES });
    mockMemberships({ data: [] });
    mockUseXlmPrice.mockReturnValue({ data: { price: '0.2500000' }, error: undefined });
    render(<ProfileOverview />);

    expect(screen.getByLabelText('$25.00 USD equivalent')).toBeInTheDocument();
    // Community tokens have no USD price, so only the XLM row carries one.
    expect(screen.getAllByLabelText(/USD equivalent$/)).toHaveLength(1);
  });

  it('shows the KYC status for the connected wallet', () => {
    mockWallet({ connected: true, publicKey: PUBLIC_KEY, network: 'TESTNET' });
    mockBalances({ data: [] });
    mockMemberships({ data: [] });
    mockUseKycStatus.mockReturnValue({
      data: { address: PUBLIC_KEY, status: 'approved', worldId: null },
      error: undefined,
    });
    render(<ProfileOverview />);

    expect(screen.getByText('KYC status')).toBeInTheDocument();
    expect(screen.getByText('KYC verified')).toBeInTheDocument();
  });

  it('announces a network mismatch as an alert', () => {
    mockWallet({
      connected: true,
      publicKey: PUBLIC_KEY,
      network: 'PUBLIC',
      expectedNetwork: 'TESTNET',
      networkMismatch: true,
    });
    mockBalances({ data: [] });
    mockMemberships({ data: [] });
    render(<ProfileOverview />);

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('CoopLumen expects TESTNET');
  });

  it('lists each balance with its asset code', () => {
    mockWallet({ connected: true, publicKey: PUBLIC_KEY, network: 'TESTNET' });
    mockBalances({ data: BALANCES });
    mockMemberships({ data: [] });
    render(<ProfileOverview />);

    expect(screen.getByText('XLM')).toBeInTheDocument();
    expect(screen.getByText('ECO')).toBeInTheDocument();
  });

  it('lists the communities the member belongs to, with each role', () => {
    mockWallet({ connected: true, publicKey: PUBLIC_KEY, network: 'TESTNET' });
    mockBalances({ data: [] });
    mockMemberships({ data: MEMBERSHIPS });
    render(<ProfileOverview />);

    expect(screen.getByText('Eco Coop')).toBeInTheDocument();
    expect(screen.getByText('Loan Circle')).toBeInTheDocument();
    expect(screen.getByText('admin')).toBeInTheDocument();
    expect(screen.getByText('observer')).toBeInTheDocument();
  });

  it('announces loading rather than rendering empty content', () => {
    mockWallet({ connected: true, publicKey: PUBLIC_KEY, network: 'TESTNET' });
    mockBalances({ isLoading: true });
    mockMemberships({ isLoading: true });
    render(<ProfileOverview />);

    expect(screen.getByText('Loading balances')).toBeInTheDocument();
    expect(screen.getByText('Loading your communities')).toBeInTheDocument();
  });

  it('offers a retry when the balances fail to load', async () => {
    const mutate = jest.fn();
    mockWallet({ connected: true, publicKey: PUBLIC_KEY, network: 'TESTNET' });
    mockBalances({ error: new Error('boom'), mutate });
    mockMemberships({ data: [] });
    render(<ProfileOverview />);

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Could not load your balances.');

    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(mutate).toHaveBeenCalledTimes(1);
  });

  it('shows an empty state when the member belongs to no communities', () => {
    mockWallet({ connected: true, publicKey: PUBLIC_KEY, network: 'TESTNET' });
    mockBalances({ data: [] });
    mockMemberships({ data: [] });
    render(<ProfileOverview />);

    expect(screen.getByText('No communities yet')).toBeInTheDocument();
  });

  it('labels the disconnect action so it is never a bare button', () => {
    mockWallet({ connected: true, publicKey: PUBLIC_KEY, network: 'TESTNET' });
    mockBalances({ data: [] });
    mockMemberships({ data: [] });
    render(<ProfileOverview />);

    expect(screen.getByRole('button', { name: 'Disconnect wallet' })).toBeInTheDocument();
  });

  it('hides World ID verification when the env variables are not configured', () => {
    mockWallet({ connected: true, publicKey: PUBLIC_KEY, network: 'TESTNET' });
    mockBalances({ data: [] });
    mockMemberships({ data: [] });
    render(<ProfileOverview />);

    expect(screen.queryByRole('heading', { level: 2, name: 'World ID' })).not.toBeInTheDocument();
  });

  it('shows World ID verification on the profile page when env is configured', () => {
    const prevAppId = process.env.NEXT_PUBLIC_WORLD_ID_APP_ID;
    const prevAction = process.env.NEXT_PUBLIC_WORLD_ID_ACTION;
    process.env.NEXT_PUBLIC_WORLD_ID_APP_ID = 'app_staging_profile';
    process.env.NEXT_PUBLIC_WORLD_ID_ACTION = 'verify-personhood';

    try {
      mockWallet({ connected: true, publicKey: PUBLIC_KEY, network: 'TESTNET' });
      mockBalances({ data: [] });
      mockMemberships({ data: [] });
      mockUseKycStatus.mockReturnValue({
        data: {
          address: PUBLIC_KEY,
          status: 'none',
          worldId: {
            verified: true,
            verifiedAt: '2026-03-01T00:00:00.000Z',
            verificationLevel: 'orb',
          },
        },
        error: undefined,
        isLoading: false,
        mutate: jest.fn(),
      });
      render(<ProfileOverview />);

      expect(screen.getByRole('heading', { level: 2, name: 'World ID' })).toBeInTheDocument();
      expect(screen.getByText('World ID verified')).toBeInTheDocument();
      expect(screen.getByText('Orb')).toBeInTheDocument();
    } finally {
      if (prevAppId === undefined) {
        delete process.env.NEXT_PUBLIC_WORLD_ID_APP_ID;
      } else {
        process.env.NEXT_PUBLIC_WORLD_ID_APP_ID = prevAppId;
      }
      if (prevAction === undefined) {
        delete process.env.NEXT_PUBLIC_WORLD_ID_ACTION;
      } else {
        process.env.NEXT_PUBLIC_WORLD_ID_ACTION = prevAction;
      }
    }
  });

  it('renders the Trustlines section with missing community token actions', () => {
    mockWallet({ connected: true, publicKey: PUBLIC_KEY, network: 'TESTNET' });
    mockBalances({ data: BALANCES });
    mockMemberships({ data: MEMBERSHIPS });
    mockUseTrustlines.mockReturnValue({
      data: [
        {
          asset_type: 'credit_alphanum4',
          asset_code: 'ECO',
          asset_issuer: ECO_ISSUER,
          balance: '250.5',
          limit: '10000',
        },
      ],
      error: undefined,
      isLoading: false,
      isValidating: false,
      mutate: jest.fn(),
    });
    render(<ProfileOverview />);

    expect(screen.getByRole('heading', { level: 2, name: 'Trustlines' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Enable token LOAN/i })).toBeInTheDocument();
  });
});
