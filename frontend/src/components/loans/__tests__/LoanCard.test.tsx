import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { LoanCard } from '../LoanCard';
import type { Loan, LoanDetail } from '@/hooks/useLoans';
import * as loansHook from '@/hooks/useLoans';

const baseLoan: Loan = {
  id: 'loan-1',
  community_id: 'community-1',
  borrower_address: 'G' + 'A'.repeat(55),
  lender_address: 'G' + 'B'.repeat(55),
  amount: '100.0000000',
  amount_repaid: '40.0000000',
  interest_rate: '0',
  total_due: '100.0000000',
  outstanding: '60.0000000',
  asset_code: 'ECO',
  asset_issuer: null,
  purpose: 'Seed capital',
  status: 'active',
  due_at: null,
  disbursed_at: null,
  closed_at: null,
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
};

describe('LoanCard', () => {
  it('renders amount, asset code, status, and purpose', () => {
    render(<LoanCard loan={baseLoan} />);
    expect(screen.getByText('100.00')).toBeInTheDocument();
    expect(screen.getByText('ECO')).toBeInTheDocument();
    expect(screen.getByText('active')).toBeInTheDocument();
    expect(screen.getByText('Seed capital')).toBeInTheDocument();
  });

  it('shows the outstanding balance for an active, partly-repaid loan', () => {
    render(<LoanCard loan={baseLoan} />);
    expect(screen.getByText(/Outstanding 60.00 ECO/)).toBeInTheDocument();
  });

  it('omits the outstanding line once a loan is repaid', () => {
    render(<LoanCard loan={{ ...baseLoan, status: 'repaid', amount_repaid: '100.0000000' }} />);
    expect(screen.queryByText(/Outstanding/)).not.toBeInTheDocument();
  });

  it('shortens borrower and lender addresses', () => {
    render(<LoanCard loan={baseLoan} />);
    expect(screen.getByText('GAAA…AAAA')).toHaveAttribute('title', baseLoan.borrower_address);
    expect(screen.getByText('GBBB…BBBB')).toHaveAttribute('title', baseLoan.lender_address);
  });

  it('shows display names instead of addresses, keeping the address on hover', () => {
    render(<LoanCard loan={{ ...baseLoan, borrower_name: 'Amina', lender_name: 'Tunde' }} />);

    expect(screen.getByText('Amina')).toHaveAttribute('title', baseLoan.borrower_address);
    expect(screen.getByText('Tunde')).toHaveAttribute('title', baseLoan.lender_address);
    expect(screen.queryByText('GAAA…AAAA')).toBeNull();
  });

  it('escapes markup in a display name', () => {
    const { container } = render(
      <LoanCard loan={{ ...baseLoan, borrower_name: '<script>alert(1)</script>' }} />
    );

    expect(container.querySelector('script')).toBeNull();
    expect(container).toHaveTextContent('<script>alert(1)</script>');
  });

  it('shows the interest rate and total due for an interest-bearing loan', () => {
    render(
      <LoanCard
        loan={{
          ...baseLoan,
          interest_rate: '10.00',
          amount_repaid: '0',
          total_due: '110.0000000',
          outstanding: '110.0000000',
        }}
      />
    );
    expect(screen.getByText(/10% interest/)).toBeInTheDocument();
    expect(screen.getByText(/110.00 ECO due/)).toBeInTheDocument();
  });

  it('omits the interest line for a zero-rate loan', () => {
    render(<LoanCard loan={baseLoan} />);
    expect(screen.queryByText(/interest/)).not.toBeInTheDocument();
  });

  it('reveals the event history when the toggle is clicked', async () => {
    const detail = {
      outstanding: '60.0000000',
      events: [
        {
          id: 'ev-1',
          loan_id: 'loan-1',
          event_type: 'created',
          amount: '100.0000000',
          payment_id: null,
          note: null,
          created_at: '2026-01-01T00:00:00.000Z',
        },
      ],
    } as LoanDetail;
    const useLoan = jest
      .spyOn(loansHook, 'useLoan')
      .mockReturnValue({ data: detail, isLoading: false } as ReturnType<typeof loansHook.useLoan>);

    render(<LoanCard loan={baseLoan} />);
    expect(screen.queryByText('Created')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Show history' }));

    expect(useLoan).toHaveBeenCalledWith('loan-1');
    expect(screen.getByText('Created')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hide history' })).toBeInTheDocument();

    useLoan.mockRestore();
  });
});
