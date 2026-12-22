import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { LocaleProvider } from '@/hooks/useLocale';
import { requestRaw } from '@/lib/api';
import { MembershipRequestsQueue } from '../MembershipRequestsQueue';

jest.mock('@/lib/api', () => {
  const actual = jest.requireActual('@/lib/api');
  return { ...actual, requestRaw: jest.fn() };
});

const mockRequestRaw = requestRaw as jest.MockedFunction<typeof requestRaw>;
const APPLICANT = `G${'B'.repeat(55)}`;

const sampleReq = {
  id: 'req-1',
  community_id: 'comm-1',
  stellar_address: APPLICANT,
  message: 'Local farmer co-op member',
  status: 'pending' as const,
  decision_reason: null,
  decided_by: null,
  decided_at: null,
  created_at: '2026-04-01T00:00:00.000Z',
  updated_at: '2026-04-01T00:00:00.000Z',
};

function renderQueue(onApproved?: () => void, locale: 'en' | 'sw' = 'en') {
  return render(
    <LocaleProvider defaultLocale={locale}>
      <MembershipRequestsQueue communityId="comm-1" onApproved={onApproved} />
    </LocaleProvider>
  );
}

describe('MembershipRequestsQueue', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('shows a loading skeleton while fetching pending requests', () => {
    mockRequestRaw.mockReturnValue(new Promise(() => {}));

    renderQueue();
    expect(screen.getByRole('status')).toHaveTextContent('Loading join requests…');
  });

  it('shows an error alert when loading pending requests fails', async () => {
    mockRequestRaw.mockRejectedValue(new Error('Forbidden'));

    renderQueue();
    expect(await screen.findByRole('alert')).toHaveTextContent('Forbidden');
  });

  it('approves a request and removes it from the queue', async () => {
    const onApproved = jest.fn();
    mockRequestRaw
      .mockResolvedValueOnce({ data: [sampleReq] })
      .mockResolvedValueOnce({ data: { ...sampleReq, status: 'approved' } });

    renderQueue(onApproved, 'en');
    expect(await screen.findByText('Local farmer co-op member')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));

    await waitFor(() => {
      expect(screen.getByText('Request approved and member added.')).toBeInTheDocument();
    });
    expect(onApproved).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(APPLICANT)).not.toBeInTheDocument();
  });

  it('requires a reason before declining and submits when provided', async () => {
    mockRequestRaw
      .mockResolvedValueOnce({ data: [sampleReq] })
      .mockResolvedValueOnce({ data: { ...sampleReq, status: 'declined' } });

    renderQueue(undefined, 'en');
    expect(await screen.findByText(APPLICANT)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Decline' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Please enter a reason before declining.');

    fireEvent.change(screen.getByLabelText(`Reason for declining (${APPLICANT})`), {
      target: { value: 'Outside region' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Decline' }));

    await waitFor(() => {
      expect(screen.getByText('Request declined.')).toBeInTheDocument();
    });
    expect(mockRequestRaw).toHaveBeenLastCalledWith(
      'POST',
      '/api/v1/communities/comm-1/membership-requests/req-1/decline',
      { auth: true, body: { reason: 'Outside region' } }
    );
  });
});
