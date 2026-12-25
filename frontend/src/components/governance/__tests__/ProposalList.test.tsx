import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { useProposals } from '@/hooks/useProposals';
import { ProposalList } from '../ProposalList';

jest.mock('@/hooks/useProposals', () => ({ useProposals: jest.fn() }));

const mockedUseProposals = useProposals as jest.Mock;

function renderList(props: Partial<Parameters<typeof ProposalList>[0]> = {}) {
  return render(<ProposalList {...{ communityId: 'community-1', ...props }} />);
}

function mockProposals(overrides: { data?: unknown[]; isLoading?: boolean; error?: unknown } = {}) {
  mockedUseProposals.mockReturnValue({
    data: overrides.data,
    error: overrides.error,
    isLoading: overrides.isLoading ?? false,
    refresh: jest.fn(),
  });
}

const baseProposal = (overrides: Record<string, unknown> = {}) => ({
  id: 'prop-1',
  community_id: 'community-1',
  proposer_address: 'GABC',
  title: 'Increase treasury allocation',
  description: 'A proposal to increase the treasury allocation.',
  type: 'treasury_spend',
  status: 'active' as const,
  quorum_percent: '50',
  voting_starts_at: '2026-01-01T00:00:00.000Z',
  voting_ends_at: '2026-01-08T00:00:00.000Z',
  total_weight: '500',
  ...overrides,
});

describe('ProposalList', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockProposals({ data: [baseProposal()] });
  });

  it('shows a loading skeleton while proposals are being fetched', () => {
    mockProposals({ data: undefined, isLoading: true });
    renderList();

    expect(screen.getByRole('status', { busy: true })).toBeInTheDocument();
  });

  it('shows an error state when the request fails', () => {
    mockProposals({ error: new Error('down') });
    renderList();

    expect(screen.getByRole('alert')).toHaveTextContent(/could not load proposals/i);
  });

  it('shows an empty state when the active tab has no proposals', () => {
    mockProposals({ data: [] });
    renderList();

    expect(screen.getByText(/no open proposals/i)).toBeInTheDocument();
  });

  it('renders populated proposals with titles and status badges', () => {
    renderList();

    expect(
      screen.getByRole('heading', { name: /increase treasury allocation/i })
    ).toBeInTheDocument();
    expect(screen.getByText('Open', { selector: 'span' })).toBeInTheDocument();
  });

  it('switches tabs and shows only proposals for the active status', () => {
    mockProposals({
      data: [
        baseProposal({ id: 'prop-1', status: 'active', title: 'Raise the quorum' }),
        baseProposal({ id: 'prop-2', status: 'passed', title: 'Burn the surplus' }),
      ],
    });
    renderList();

    expect(screen.getByRole('heading', { name: /raise the quorum/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: /passed/i }));

    expect(screen.queryByRole('heading', { name: /raise the quorum/i })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /burn the surplus/i })).toBeInTheDocument();
  });

  it('shows the tally weight for each proposal', () => {
    renderList();

    expect(screen.getByText(/500 votes cast/)).toBeInTheDocument();
  });
});
