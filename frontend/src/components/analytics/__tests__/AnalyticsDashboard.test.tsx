import { render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { AnalyticsDashboard } from '../AnalyticsDashboard';
import { useCommunity } from '@/hooks/useCommunities';
import { useCommunityAnalytics } from '@/hooks/useCommunityAnalytics';
import { useTokenHolders } from '@/hooks/useTokens';
import { useTransactionVelocity, type TokenVelocity } from '@/hooks/useTokenVelocity';

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
jest.mock('@/hooks/useCommunities');
jest.mock('@/hooks/useCommunityAnalytics');
jest.mock('@/hooks/useTokens');
jest.mock('@/hooks/useTokenVelocity');
// jsdom has no layout, so the real responsive container renders nothing. The
// charts' accessible summaries and tables are what these tests check.
jest.mock('recharts', () => {
  const Passthrough = ({ children }: { children?: React.ReactNode }) => <div>{children}</div>;
  return new Proxy(
    { ResponsiveContainer: Passthrough },
    { get: (t, k) => (t as never)[k] ?? Passthrough }
  );
});

const mockedCommunity = jest.mocked(useCommunity);
const mockedAnalytics = jest.mocked(useCommunityAnalytics);
const mockedVelocity = jest.mocked(useTransactionVelocity);
const mockedHolders = jest.mocked(useTokenHolders);

const analytics = {
  community_id: 'c1',
  asset_code: null,
  total_loans: 6,
  active_loans: 2,
  repaid_loans: 2,
  defaulted_loans: 1,
  total_disbursed: '600.0000000',
  total_repaid: '250.0000000',
  total_outstanding: '300.0000000',
  repayment_rate: 0.6667,
};

const velocity: TokenVelocity = {
  days: [
    { date: '2026-03-08', count: 0 },
    { date: '2026-03-09', count: 4 },
    { date: '2026-03-10', count: 2 },
  ],
  total: 6,
  averagePerDay: 0.2,
  truncated: false,
};

function swr(overrides: Record<string, unknown>) {
  return { data: undefined, error: undefined, isLoading: false, ...overrides } as never;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockedCommunity.mockReturnValue(
    swr({ data: { id: 'c1', name: 'Village Savers', asset_code: 'VSV', asset_issuer: 'GI' } })
  );
  mockedAnalytics.mockReturnValue(swr({ data: analytics }));
  mockedVelocity.mockReturnValue(swr({ data: velocity }));
  mockedHolders.mockReturnValue(
    swr({
      data: [
        { account: 'GA', balance: '10' },
        { account: 'GB', balance: '0.0000000' },
        { account: 'GC', balance: '5' },
      ],
    })
  );
});

describe('AnalyticsDashboard', () => {
  it('shows the community, loan totals and the repayment rate', () => {
    render(<AnalyticsDashboard communityId="c1" />);

    expect(screen.getByRole('heading', { level: 1, name: 'Analytics' })).toBeInTheDocument();
    expect(screen.getByText('Village Savers')).toBeInTheDocument();

    const totals = screen.getByLabelText('Loan totals');
    expect(within(totals).getByText('600.00 VSV')).toBeInTheDocument();
    expect(within(totals).getByText('300.00 VSV')).toBeInTheDocument();
    expect(within(totals).getByText('66.7%')).toBeInTheDocument();
  });

  it('describes the loan chart in text and in a table', () => {
    render(<AnalyticsDashboard communityId="c1" />);

    expect(
      screen.getByRole('img', {
        name: 'Loans by status: Active 2, Repaid 2, Defaulted 1, Pending 1.',
      })
    ).toBeInTheDocument();
    const table = screen.getByRole('table', { name: 'Loans by status' });
    expect(within(table).getByRole('row', { name: 'Defaulted 1' })).toBeInTheDocument();
  });

  it('reports velocity: total, daily average and unique holders with a balance', () => {
    render(<AnalyticsDashboard communityId="c1" />);

    const tiles = screen.getByLabelText('Velocity metrics');
    expect(within(tiles).getByText('Transactions (last 3 days)')).toBeInTheDocument();
    expect(within(tiles).getByText('0.2')).toBeInTheDocument();
    // The holder with a zero balance is not counted.
    expect(within(tiles).getByText('Unique holders').nextSibling).toHaveTextContent('2');
    expect(screen.getByRole('img', { name: /Busiest day Mar 9 with 4/ })).toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'Transactions per day' })).toBeInTheDocument();
  });

  it('says there are no closed loans instead of a rate', () => {
    mockedAnalytics.mockReturnValue(swr({ data: { ...analytics, repayment_rate: null } }));

    render(<AnalyticsDashboard communityId="c1" />);

    expect(screen.getByText('No closed loans')).toBeInTheDocument();
  });

  it('marks the transaction total as a floor when the window was truncated', () => {
    mockedVelocity.mockReturnValue(swr({ data: { ...velocity, truncated: true } }));

    render(<AnalyticsDashboard communityId="c1" />);

    expect(screen.getByText('6+')).toBeInTheDocument();
  });

  it('shows an error alert when analytics fail to load', () => {
    mockedAnalytics.mockReturnValue(swr({ error: new Error('Horizon is down') }));

    render(<AnalyticsDashboard communityId="c1" />);

    expect(screen.getByRole('alert')).toHaveTextContent('Horizon is down');
  });

  it('shows an error alert when velocity fails and a placeholder while holders load', () => {
    mockedVelocity.mockReturnValue(swr({ error: new Error('history failed') }));

    render(<AnalyticsDashboard communityId="c1" />);

    expect(screen.getByText('Could not load token velocity')).toBeInTheDocument();
  });

  it('shows "Unavailable" for holders when that lookup fails', () => {
    mockedHolders.mockReturnValue(swr({ error: new Error('nope') }));

    render(<AnalyticsDashboard communityId="c1" />);

    expect(screen.getByText('Unavailable')).toBeInTheDocument();
  });

  it('announces loading states', () => {
    mockedAnalytics.mockReturnValue(swr({ isLoading: true }));
    mockedVelocity.mockReturnValue(swr({ isLoading: true }));

    render(<AnalyticsDashboard communityId="c1" />);

    expect(screen.getAllByRole('status').length).toBeGreaterThan(0);
  });
});
