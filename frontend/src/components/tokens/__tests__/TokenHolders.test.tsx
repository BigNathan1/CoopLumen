import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { TokenHolders } from '@/components/tokens/TokenHolders';
import { useCommunityMembers } from '@/hooks/useCommunityMembers';
import { useTokenHolders } from '@/hooks/useTokens';

jest.mock('@/hooks/useTokens', () => ({
  useTokenHolders: jest.fn(),
}));

jest.mock('@/hooks/useCommunityMembers', () => ({
  useCommunityMembers: jest.fn(),
}));

const mockUseTokenHolders = useTokenHolders as jest.MockedFunction<typeof useTokenHolders>;
const mockUseCommunityMembers = useCommunityMembers as jest.MockedFunction<
  typeof useCommunityMembers
>;

const ISSUER = 'G' + 'I'.repeat(55);
const ADDR_A = 'G' + 'A'.repeat(55);
const ADDR_B = 'G' + 'B'.repeat(55);
const ADDR_C = 'G' + 'C'.repeat(55);

describe('TokenHolders', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    mockUseCommunityMembers.mockReturnValue({
      data: [{ stellar_address: ADDR_B, role: 'member', joined_at: '2026-01-01T00:00:00Z' }],
      error: undefined,
      isLoading: false,
    } as ReturnType<typeof useCommunityMembers>);
  });

  it('renders a loading status while holders are fetching', () => {
    mockUseTokenHolders.mockReturnValue({
      data: undefined,
      error: undefined,
      isLoading: true,
    } as ReturnType<typeof useTokenHolders>);

    render(<TokenHolders assetCode="COOP" issuer={ISSUER} communityId="comm-1" />);
    expect(screen.getByRole('status')).toHaveTextContent('Loading holders…');
  });

  it('renders an error alert when fetching holders fails', () => {
    mockUseTokenHolders.mockReturnValue({
      data: undefined,
      error: new Error('Horizon timeout'),
      isLoading: false,
    } as ReturnType<typeof useTokenHolders>);

    render(<TokenHolders assetCode="COOP" issuer={ISSUER} communityId="comm-1" />);
    expect(screen.getByRole('alert')).toHaveTextContent('Horizon timeout');
  });

  it('renders an empty state when there are no holders', () => {
    mockUseTokenHolders.mockReturnValue({
      data: [],
      error: undefined,
      isLoading: false,
    } as unknown as ReturnType<typeof useTokenHolders>);

    render(<TokenHolders assetCode="COOP" issuer={ISSUER} communityId="comm-1" />);
    expect(screen.getByText('No holders yet')).toBeInTheDocument();
  });

  it('sorts holders by balance descending, marks members, and copies full addresses', async () => {
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    mockUseTokenHolders.mockReturnValue({
      data: [
        { account: ADDR_A, balance: '50.0000000' },
        { account: ADDR_B, balance: '250.5000000' },
        { account: ADDR_C, balance: '100.0000000' },
      ],
      error: undefined,
      isLoading: false,
    } as ReturnType<typeof useTokenHolders>);

    render(<TokenHolders assetCode="COOP" issuer={ISSUER} communityId="comm-1" />);

    const rows = screen.getAllByRole('row').slice(1);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent('250.5 COOP');
    expect(rows[0]).toHaveTextContent('Member');
    expect(rows[1]).toHaveTextContent('100 COOP');
    expect(rows[1]).not.toHaveTextContent('Member');
    expect(rows[2]).toHaveTextContent('50 COOP');

    const addressNode = screen.getByTitle(ADDR_B);
    expect(addressNode).toHaveTextContent(`${ADDR_B.slice(0, 6)}…${ADDR_B.slice(-4)}`);

    fireEvent.click(screen.getAllByRole('button', { name: 'Copy address' })[0]);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(ADDR_B));
  });

  it('paginates holders across pages', () => {
    mockUseTokenHolders.mockReturnValue({
      data: [
        { account: ADDR_A, balance: '300' },
        { account: ADDR_B, balance: '200' },
        { account: ADDR_C, balance: '100' },
      ],
      error: undefined,
      isLoading: false,
    } as ReturnType<typeof useTokenHolders>);

    render(<TokenHolders assetCode="COOP" issuer={ISSUER} communityId="comm-1" pageSize={2} />);

    expect(screen.getByText('300 COOP')).toBeInTheDocument();
    expect(screen.getByText('200 COOP')).toBeInTheDocument();
    expect(screen.queryByText('100 COOP')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Page 2' }));
    expect(screen.getByText('100 COOP')).toBeInTheDocument();
    expect(screen.queryByText('300 COOP')).not.toBeInTheDocument();
  });
});
