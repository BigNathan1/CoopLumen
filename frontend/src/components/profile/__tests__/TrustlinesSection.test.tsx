import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TrustlinesSection } from '@/components/profile/TrustlinesSection';
import type { Membership } from '@/hooks/useMemberships';
import {
  INSUFFICIENT_RESERVE_MESSAGE,
  useAddTrustline,
  useTrustlines,
  type Trustline,
} from '@/hooks/useTrustlines';

jest.mock('@/hooks/useTrustlines', () => ({
  ...jest.requireActual('@/hooks/useTrustlines'),
  useTrustlines: jest.fn(),
  useAddTrustline: jest.fn(),
}));

const mockUseTrustlines = useTrustlines as jest.Mock;
const mockUseAddTrustline = useAddTrustline as jest.Mock;

const PUBLIC_KEY = `G${'A'.repeat(55)}`;
const ECO_ISSUER = `G${'B'.repeat(55)}`;
const LOAN_ISSUER = `G${'C'.repeat(55)}`;

const TRUSTLINES: Trustline[] = [
  {
    asset_type: 'credit_alphanum4',
    asset_code: 'ECO',
    asset_issuer: ECO_ISSUER,
    balance: '250.5000000',
    limit: '10000.0000000',
  },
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
    role: 'member',
    joinedAt: '2026-02-01T00:00:00.000Z',
  },
];

function setupTrustlines(overrides: Partial<ReturnType<typeof useTrustlines>> = {}) {
  mockUseTrustlines.mockReturnValue({
    data: undefined,
    error: undefined,
    isLoading: false,
    isValidating: false,
    mutate: jest.fn(),
    ...overrides,
  });
}

function setupAddTrustline(overrides: Partial<ReturnType<typeof useAddTrustline>> = {}) {
  mockUseAddTrustline.mockReturnValue({
    addTrustline: jest.fn(),
    loading: false,
    error: null,
    clearError: jest.fn(),
    ...overrides,
  });
}

beforeEach(() => {
  jest.resetAllMocks();
  setupTrustlines();
  setupAddTrustline();
});

describe('TrustlinesSection', () => {
  it('explains trustlines and the 0.5 XLM reserve in plain language', () => {
    setupTrustlines({ data: [] });
    render(<TrustlinesSection publicKey={PUBLIC_KEY} memberships={[]} />);

    expect(screen.getByRole('heading', { level: 2, name: 'Trustlines' })).toBeInTheDocument();
    expect(screen.getByText(/0\.5 XLM/i)).toBeInTheDocument();
    expect(screen.getByText(/receive and hold a community token/i)).toBeInTheDocument();
  });

  it('announces the loading state while trustlines are being fetched', () => {
    setupTrustlines({ isLoading: true });
    render(<TrustlinesSection publicKey={PUBLIC_KEY} memberships={MEMBERSHIPS} />);

    expect(screen.getByText('Loading trustlines')).toBeInTheDocument();
  });

  it('shows an error alert and retry button when trustlines fail to load', async () => {
    const mutate = jest.fn();
    setupTrustlines({ error: new Error('Horizon unavailable'), mutate });
    render(<TrustlinesSection publicKey={PUBLIC_KEY} memberships={MEMBERSHIPS} />);

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Could not load your trustlines.');

    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(mutate).toHaveBeenCalledTimes(1);
  });

  it('lists established trustlines with balance and limit', () => {
    setupTrustlines({ data: TRUSTLINES });
    render(<TrustlinesSection publicKey={PUBLIC_KEY} memberships={MEMBERSHIPS} />);

    expect(screen.getByText('ECO')).toBeInTheDocument();
    expect(screen.getByText('Balance')).toBeInTheDocument();
    expect(screen.getByText('250.50')).toBeInTheDocument();
    expect(screen.getByText('Limit')).toBeInTheDocument();
    expect(screen.getByText('10,000.00')).toBeInTheDocument();
  });

  it('shows Enable token only for memberships without a trustline and runs the success path', async () => {
    const reloadTrustlines = jest.fn().mockResolvedValue(undefined);
    const onTrustlineAdded = jest.fn();
    const addTrustline = jest.fn().mockResolvedValue('TX_HASH_1');

    setupTrustlines({ data: TRUSTLINES, mutate: reloadTrustlines });
    setupAddTrustline({ addTrustline });

    render(
      <TrustlinesSection
        publicKey={PUBLIC_KEY}
        memberships={MEMBERSHIPS}
        networkPassphrase="Test SDF Network ; September 2015"
        onTrustlineAdded={onTrustlineAdded}
      />
    );

    // ECO already has a trustline; only LOAN should appear as missing.
    const enableButtons = screen.getAllByRole('button', { name: /Enable token/i });
    expect(enableButtons).toHaveLength(1);
    expect(enableButtons[0]).toHaveAccessibleName('Enable token LOAN for Loan Circle');

    await userEvent.click(enableButtons[0]);

    await waitFor(() =>
      expect(addTrustline).toHaveBeenCalledWith({
        accountPublicKey: PUBLIC_KEY,
        assetCode: 'LOAN',
        assetIssuer: LOAN_ISSUER,
        networkPassphrase: 'Test SDF Network ; September 2015',
      })
    );
    expect(reloadTrustlines).toHaveBeenCalledTimes(1);
    expect(onTrustlineAdded).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/Enabled LOAN for Loan Circle/i)).toBeInTheDocument();
  });

  it('shows a loading state on the Enable token button while signing and submitting', async () => {
    let resolveAdd!: (hash: string) => void;
    const addTrustline = jest.fn(
      () =>
        new Promise<string>((resolve) => {
          resolveAdd = resolve;
        })
    );

    setupTrustlines({ data: TRUSTLINES });
    setupAddTrustline({ addTrustline });

    render(<TrustlinesSection publicKey={PUBLIC_KEY} memberships={MEMBERSHIPS} />);

    const button = screen.getByRole('button', { name: /Enable token LOAN/i });
    await userEvent.click(button);

    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByText('Enabling LOAN')).toBeInTheDocument();

    resolveAdd('TX_HASH_2');
    await waitFor(() => expect(button).not.toBeDisabled());
  });

  it('displays a specific message when XLM is insufficient for the trustline reserve', async () => {
    const addTrustline = jest.fn().mockRejectedValue(new Error(INSUFFICIENT_RESERVE_MESSAGE));
    setupTrustlines({ data: TRUSTLINES });
    setupAddTrustline({ addTrustline, error: INSUFFICIENT_RESERVE_MESSAGE });

    render(<TrustlinesSection publicKey={PUBLIC_KEY} memberships={MEMBERSHIPS} />);

    await userEvent.click(screen.getByRole('button', { name: /Enable token LOAN/i }));

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(INSUFFICIENT_RESERVE_MESSAGE);
    expect(alert).toHaveTextContent(/0\.5 XLM/i);
  });

  it('displays an error alert when enabling a token fails for another reason', async () => {
    const addTrustline = jest.fn().mockRejectedValue(new Error('Freighter declined to sign'));
    setupTrustlines({ data: TRUSTLINES });
    setupAddTrustline({ addTrustline, error: 'Freighter declined to sign' });

    render(<TrustlinesSection publicKey={PUBLIC_KEY} memberships={MEMBERSHIPS} />);

    await userEvent.click(screen.getByRole('button', { name: /Enable token LOAN/i }));

    expect(screen.getByRole('alert')).toHaveTextContent('Freighter declined to sign');
  });

  it('does not prompt the asset issuer to add a trustline to its own token', () => {
    setupTrustlines({ data: [] });
    const issuerMembership: Membership[] = [
      {
        communityId: 'community-own',
        communityName: 'Own Coop',
        assetCode: 'OWN',
        assetIssuer: PUBLIC_KEY,
        role: 'admin',
        joinedAt: '2026-01-01T00:00:00.000Z',
      },
    ];

    render(<TrustlinesSection publicKey={PUBLIC_KEY} memberships={issuerMembership} />);

    expect(screen.queryByRole('button', { name: /Enable token/i })).not.toBeInTheDocument();
    expect(screen.getByText('No trustlines enabled yet.')).toBeInTheDocument();
  });

  it('disables Enable token when Freighter is on the wrong network', () => {
    setupTrustlines({ data: TRUSTLINES });
    render(
      <TrustlinesSection publicKey={PUBLIC_KEY} memberships={MEMBERSHIPS} networkMismatch={true} />
    );

    expect(screen.getByRole('button', { name: /Enable token LOAN/i })).toBeDisabled();
  });
});
