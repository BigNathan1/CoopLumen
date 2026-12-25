import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ApiError, requestRaw } from '@/lib/api';
import { TransactionDetail } from '../TransactionDetail';

jest.mock('@/lib/api', () => {
  const actual = jest.requireActual('@/lib/api');
  return {
    ...actual,
    requestRaw: jest.fn(),
  };
});

const mockRequestRaw = requestRaw as jest.MockedFunction<typeof requestRaw>;
const HASH = 'a'.repeat(64);

describe('TransactionDetail', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('shows a loading skeleton while fetching the transaction', () => {
    mockRequestRaw.mockReturnValue(new Promise(() => {}));

    render(<TransactionDetail hash={HASH} />);
    expect(screen.getByRole('status')).toHaveTextContent('Loading transaction');
  });

  it('renders status, time, fee, memo, decoded operations, and related links on success', async () => {
    mockRequestRaw.mockResolvedValue({
      data: {
        hash: HASH,
        ledger: 4200,
        created_at: '2026-03-04T09:30:00.000Z',
        source_account: 'GABC1234567890',
        fee_charged: '1000',
        successful: true,
        memo_type: 'text',
        memo: 'Loan payout',
        operation_count: 1,
      },
      meta: {
        decoded: {
          envelopeType: 'transaction',
          hash: HASH,
          sourceAccount: 'GABC1234567890',
          fee: '1000',
          feeXlm: '0.0001000',
          memo: { type: 'text', value: 'Loan payout' },
          operationCount: 1,
          operations: [
            {
              index: 0,
              type: 'payment',
              sourceAccount: null,
              summary: 'Send 25 XLM to GXYZ...1234',
            },
          ],
          summary: 'Send 25 XLM to GXYZ...1234',
        },
        related: {
          loans: [{ id: 'loan-9', communityId: 'comm-1' }],
          proposals: [{ id: 'prop-3', title: 'Expand solar grid', communityId: 'comm-1' }],
        },
      },
    });

    render(<TransactionDetail hash={HASH} />);

    expect(await screen.findByText('Confirmed')).toBeInTheDocument();
    expect(screen.getByText('0.0001 XLM (1000 stroops)')).toBeInTheDocument();
    expect(screen.getByText('Loan payout (text)')).toBeInTheDocument();
    expect(screen.getByText('Send 25 XLM to GXYZ...1234')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Loan loan-9' })).toHaveAttribute(
      'href',
      '/communities/comm-1/loans'
    );
    expect(screen.getByRole('link', { name: 'Proposal: Expand solar grid' })).toHaveAttribute(
      'href',
      '/communities/comm-1/governance'
    );
    expect(document.querySelector('time')).toHaveAttribute('datetime', '2026-03-04T09:30:00.000Z');
  });

  it('renders a pending state when a transaction has not finalized yet', async () => {
    mockRequestRaw.mockResolvedValue({
      data: {
        hash: HASH,
        fee_charged: '100',
        pending: true,
        memo_type: 'none',
      },
    });

    render(<TransactionDetail hash={HASH} />);

    expect(await screen.findByText('Confirmation pending')).toBeInTheDocument();
    const pendingElements = screen.getAllByText('Pending');
    expect(pendingElements[0]).toHaveAttribute('data-variant', 'warning');
  });

  it('renders a not-found state when the API returns 404', async () => {
    mockRequestRaw.mockRejectedValue(new ApiError('Not found', { status: 404 }));

    render(<TransactionDetail hash={HASH} />);

    expect(await screen.findByText('Transaction not found')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to communities' })).toHaveAttribute(
      'href',
      '/communities'
    );
  });

  it('renders an error alert and retries on button click', async () => {
    mockRequestRaw
      .mockRejectedValueOnce(new ApiError('Horizon unavailable', { status: 502 }))
      .mockResolvedValueOnce({
        data: { hash: HASH, successful: true, fee_charged: '100', memo_type: 'none' },
      });

    render(<TransactionDetail hash={HASH} />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Horizon unavailable');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    await waitFor(() => {
      expect(screen.getByText('Confirmed')).toBeInTheDocument();
    });
    expect(mockRequestRaw).toHaveBeenCalledTimes(2);
  });
});
