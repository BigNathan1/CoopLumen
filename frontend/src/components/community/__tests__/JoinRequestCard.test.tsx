import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { LocaleProvider } from '@/hooks/useLocale';
import { requestRaw } from '@/lib/api';
import { JoinRequestCard } from '../JoinRequestCard';

jest.mock('@/lib/api', () => {
  const actual = jest.requireActual('@/lib/api');
  return { ...actual, requestRaw: jest.fn() };
});

const mockRequestRaw = requestRaw as jest.MockedFunction<typeof requestRaw>;

function renderCard(locale: 'en' | 'sw' = 'en') {
  return render(
    <LocaleProvider defaultLocale={locale}>
      <JoinRequestCard communityId="comm-1" />
    </LocaleProvider>
  );
}

describe('JoinRequestCard', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('submits a join request with optional message and shows pending status', async () => {
    mockRequestRaw.mockResolvedValue({
      data: {
        id: 'req-1',
        community_id: 'comm-1',
        stellar_address: `G${'A'.repeat(55)}`,
        message: 'Happy to contribute',
        status: 'pending',
        decision_reason: null,
        decided_by: null,
        decided_at: null,
        created_at: '2026-04-01T00:00:00.000Z',
        updated_at: '2026-04-01T00:00:00.000Z',
      },
    });

    renderCard('en');
    fireEvent.change(screen.getByLabelText('Message (optional)'), {
      target: { value: 'Happy to contribute' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Request to join' }));

    expect(
      await screen.findByText('Your join request is pending admin review.')
    ).toBeInTheDocument();
    expect(mockRequestRaw).toHaveBeenCalledWith(
      'POST',
      '/api/v1/communities/comm-1/membership-requests',
      { auth: true, body: { message: 'Happy to contribute' } }
    );
  });

  it('shows a loading label while submitting the request', () => {
    mockRequestRaw.mockReturnValue(new Promise(() => {}));

    renderCard('sw');
    fireEvent.click(screen.getByRole('button', { name: 'Omba kujiunga' }));

    expect(screen.getByText('Inatuma ombi…')).toBeInTheDocument();
  });

  it('shows an error alert when submission fails', async () => {
    mockRequestRaw.mockRejectedValue(new Error('Already pending'));

    renderCard('en');
    fireEvent.click(screen.getByRole('button', { name: 'Request to join' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Already pending');
    });
  });
});
