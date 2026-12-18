import { render, screen } from '@testing-library/react';
import useSWR from 'swr';

import { CommunityHealthScore } from '@/components/community/CommunityHealthScore';

jest.mock('swr', () => jest.fn());

const mockUseSWR = useSWR as jest.Mock;

const HEALTH_DATA = {
  score: 62,
  activityScore: 50,
  repaymentRate: 80,
  participationRate: 50,
  activeMembers: 10,
  participatingMembers: 5,
  recentTransactions: 25,
  windowDays: 30,
};

describe('CommunityHealthScore', () => {
  beforeEach(() => {
    jest.resetAllMocks();
  });

  it('renders the overall community health score', () => {
    mockUseSWR.mockReturnValue({
      data: HEALTH_DATA,
      error: undefined,
      isLoading: false,
    });

    render(<CommunityHealthScore communityId="uuid-1" />);

    expect(screen.getByText('62')).toBeInTheDocument();
    expect(screen.getByText('/ 100')).toBeInTheDocument();
  });

  it('renders all three health metrics', () => {
    mockUseSWR.mockReturnValue({
      data: HEALTH_DATA,
      error: undefined,
      isLoading: false,
    });

    render(<CommunityHealthScore communityId="uuid-1" />);

    expect(screen.getByText('Activity')).toBeInTheDocument();
    expect(screen.getByText('Repayment')).toBeInTheDocument();
    expect(screen.getByText('Participation')).toBeInTheDocument();
  });

  it('exposes progress bars to assistive technology', () => {
    mockUseSWR.mockReturnValue({
      data: HEALTH_DATA,
      error: undefined,
      isLoading: false,
    });

    render(<CommunityHealthScore communityId="uuid-1" />);

    expect(
      screen.getByRole('progressbar', { name: 'Activity' })
    ).toHaveAttribute('aria-valuenow', '50');

    expect(
      screen.getByRole('progressbar', { name: 'Repayment' })
    ).toHaveAttribute('aria-valuenow', '80');

    expect(
      screen.getByRole('progressbar', { name: 'Participation' })
    ).toHaveAttribute('aria-valuenow', '50');
  });

  it('shows a loading status while metrics are being fetched', () => {
    mockUseSWR.mockReturnValue({
      data: undefined,
      error: undefined,
      isLoading: true,
    });

    render(<CommunityHealthScore communityId="uuid-1" />);

    expect(screen.getByRole('status')).toHaveTextContent(
      'Loading community health metrics'
    );
  });

  it('shows an accessible error when the request fails', () => {
    mockUseSWR.mockReturnValue({
      data: undefined,
      error: new Error('Network error'),
      isLoading: false,
    });

    render(<CommunityHealthScore communityId="uuid-1" />);

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Community health information is currently unavailable'
    );
  });

  it('handles unavailable repayment information', () => {
    mockUseSWR.mockReturnValue({
      data: {
        ...HEALTH_DATA,
        repaymentRate: null,
      },
      error: undefined,
      isLoading: false,
    });

    render(<CommunityHealthScore communityId="uuid-1" />);

    expect(screen.getByText('Not available')).toBeInTheDocument();

    expect(
      screen.queryByRole('progressbar', { name: 'Repayment' })
    ).not.toBeInTheDocument();
  });

  it('handles a community without enough data for a score', () => {
    mockUseSWR.mockReturnValue({
      data: {
        ...HEALTH_DATA,
        score: null,
        activityScore: null,
        participationRate: null,
        repaymentRate: null,
        activeMembers: 0,
        participatingMembers: 0,
      },
      error: undefined,
      isLoading: false,
    });

    render(<CommunityHealthScore communityId="uuid-1" />);

    expect(screen.getByRole('status')).toHaveTextContent(
      'More community activity is required'
    );
  });
});
