import { render, screen } from '@testing-library/react';
import { requestRaw } from '@/lib/api';
import { InviteAcceptCard } from '../InviteAcceptCard';

jest.mock('@/lib/api', () => {
  const actual = jest.requireActual('@/lib/api');
  return { ...actual, requestRaw: jest.fn() };
});

const mockRequestRaw = requestRaw as jest.MockedFunction<typeof requestRaw>;

describe('InviteAcceptCard', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('shows a loading skeleton while redeeming the invite token', () => {
    mockRequestRaw.mockReturnValue(new Promise(() => {}));

    render(<InviteAcceptCard communityId="comm-1" token="valid_token_value_123" />);
    expect(screen.getByRole('status')).toHaveTextContent('Checking invite link…');
  });

  it('shows a welcome message when the invite joins the community', async () => {
    mockRequestRaw.mockResolvedValue({
      data: { mode: 'join', member: { stellar_address: `G${'A'.repeat(55)}`, role: 'member' } },
    });

    render(<InviteAcceptCard communityId="comm-1" token="valid_token_value_123" />);
    expect(await screen.findByText('Welcome to the community')).toBeInTheDocument();
  });

  it('shows a pending request message when inviteMode is request', async () => {
    mockRequestRaw.mockResolvedValue({
      data: { mode: 'request', request: { id: 'req-1', status: 'pending' } },
    });

    render(<InviteAcceptCard communityId="comm-1" token="valid_token_value_123" />);
    expect(await screen.findByText('Join request submitted')).toBeInTheDocument();
  });

  it('shows an error alert when the invite is invalid or expired', async () => {
    mockRequestRaw.mockRejectedValue(new Error('This invite link has expired'));

    render(<InviteAcceptCard communityId="comm-1" token="expired_token_value" />);
    expect(await screen.findByRole('alert')).toHaveTextContent('This invite link has expired');
  });
});
