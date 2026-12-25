import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { LoanActions } from '../LoanActions';
import type { Loan } from '@/hooks/useLoans';
import * as hook from '@/hooks/useLoanActions';
import * as walletHook from '@/hooks/useWallet';

const BORROWER_ADDRESS = 'G' + 'A'.repeat(55);
const LENDER_ADDRESS = 'G' + 'B'.repeat(55);
const OTHER_ADDRESS = 'G' + 'C'.repeat(55);

const PAST_DUE_AT = '2020-01-01T00:00:00.000Z';
const FUTURE_DUE_AT = '2099-01-01T00:00:00.000Z';

const baseLoan: Loan = {
  id: 'loan-1',
  community_id: 'community-1',
  borrower_address: BORROWER_ADDRESS,
  lender_address: LENDER_ADDRESS,
  amount: '100.0000000',
  amount_repaid: '0',
  interest_rate: '0',
  total_due: '100.0000000',
  outstanding: '100.0000000',
  asset_code: 'ECO',
  asset_issuer: null,
  purpose: null,
  status: 'pending',
  due_at: null,
  disbursed_at: null,
  closed_at: null,
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
};

const overdueActiveLoan: Loan = {
  ...baseLoan,
  status: 'active',
  due_at: PAST_DUE_AT,
};

type Actions = ReturnType<typeof hook.useLoanActions>;

function mockWallet(publicKey: string | null = LENDER_ADDRESS) {
  return jest.spyOn(walletHook, 'useWallet').mockReturnValue({
    publicKey,
    connected: Boolean(publicKey),
    connecting: false,
    error: null,
    network: 'TESTNET',
    networkPassphrase: 'Test SDF Network ; September 2015',
    expectedNetwork: 'TESTNET',
    isCorrectNetwork: true,
    networkMismatch: false,
    connect: jest.fn(),
    disconnect: jest.fn(),
    authenticate: jest.fn(),
    selectedWalletId: 'freighter',
    selectWallet: jest.fn(),
    connectWithWallet: jest.fn(),
  });
}

function mockActions(overrides: Partial<Actions> = {}): Actions {
  const actions: Actions = {
    disburse: jest.fn().mockResolvedValue(baseLoan),
    repay: jest.fn().mockResolvedValue(baseLoan),
    markDefaulted: jest.fn().mockResolvedValue({ ...overdueActiveLoan, status: 'defaulted' }),
    cancel: jest.fn().mockResolvedValue(baseLoan),
    clearError: jest.fn(),
    pending: false,
    error: null,
    ...overrides,
  };
  jest.spyOn(hook, 'useLoanActions').mockReturnValue(actions);
  return actions;
}

afterEach(() => {
  jest.restoreAllMocks();
});

describe('LoanActions', () => {
  it('renders nothing for a terminal loan', () => {
    mockWallet(LENDER_ADDRESS);
    mockActions();
    const { container } = render(<LoanActions loan={{ ...baseLoan, status: 'repaid' }} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('offers disburse and cancel for a pending loan', async () => {
    mockWallet(LENDER_ADDRESS);
    const actions = mockActions();
    render(<LoanActions loan={baseLoan} />);

    await userEvent.click(screen.getByRole('button', { name: 'Disburse' }));
    expect(actions.disburse).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(actions.cancel).toHaveBeenCalledTimes(1);
  });

  it('disables repay until a valid amount within the outstanding balance', async () => {
    mockWallet(BORROWER_ADDRESS);
    const actions = mockActions();
    render(<LoanActions loan={{ ...baseLoan, status: 'active' }} />);

    const repayBtn = screen.getByRole('button', { name: 'Repay' });
    expect(repayBtn).toBeDisabled();

    await userEvent.type(screen.getByLabelText('Repay amount'), '250');
    expect(repayBtn).toBeDisabled(); // exceeds the 100 outstanding

    await userEvent.clear(screen.getByLabelText('Repay amount'));
    await userEvent.type(screen.getByLabelText('Repay amount'), '25');
    expect(repayBtn).toBeEnabled();

    await userEvent.click(repayBtn);
    expect(actions.repay).toHaveBeenCalledWith('25');
  });

  describe('Mark as defaulted', () => {
    it('hides the button before the due date', () => {
      mockWallet(LENDER_ADDRESS);
      mockActions();
      render(<LoanActions loan={{ ...baseLoan, status: 'active', due_at: FUTURE_DUE_AT }} />);

      expect(screen.queryByRole('button', { name: 'Mark as defaulted' })).not.toBeInTheDocument();
    });

    it('hides the button when due_at is null', () => {
      mockWallet(LENDER_ADDRESS);
      mockActions();
      render(<LoanActions loan={{ ...baseLoan, status: 'active', due_at: null }} />);

      expect(screen.queryByRole('button', { name: 'Mark as defaulted' })).not.toBeInTheDocument();
    });

    it('hides the button for non-lenders (borrower, third party, and disconnected)', () => {
      mockActions();

      mockWallet(BORROWER_ADDRESS);
      const { rerender } = render(<LoanActions loan={overdueActiveLoan} />);
      expect(screen.queryByRole('button', { name: 'Mark as defaulted' })).not.toBeInTheDocument();

      mockWallet(OTHER_ADDRESS);
      rerender(<LoanActions loan={overdueActiveLoan} />);
      expect(screen.queryByRole('button', { name: 'Mark as defaulted' })).not.toBeInTheDocument();

      mockWallet(null);
      rerender(<LoanActions loan={overdueActiveLoan} />);
      expect(screen.queryByRole('button', { name: 'Mark as defaulted' })).not.toBeInTheDocument();
    });

    it('opens confirmation dialog with reputation warning and submits with an optional note', async () => {
      mockWallet(LENDER_ADDRESS);
      const actions = mockActions();
      render(<LoanActions loan={overdueActiveLoan} />);

      await userEvent.click(screen.getByRole('button', { name: 'Mark as defaulted' }));

      const dialog = screen.getByRole('dialog', { name: 'Mark loan as defaulted' });
      expect(dialog).toBeInTheDocument();
      expect(dialog).toHaveTextContent(/reputation/i);

      await userEvent.type(
        screen.getByLabelText('Note (optional)'),
        'Borrower unresponsive after 30 days'
      );
      await userEvent.click(screen.getByRole('button', { name: 'Confirm default' }));

      expect(actions.markDefaulted).toHaveBeenCalledWith('Borrower unresponsive after 30 days');
      await waitFor(() => {
        expect(
          screen.queryByRole('dialog', { name: 'Mark loan as defaulted' })
        ).not.toBeInTheDocument();
      });
    });

    it('submits without a note when the note field is left blank', async () => {
      mockWallet(LENDER_ADDRESS);
      const actions = mockActions();
      render(<LoanActions loan={overdueActiveLoan} />);

      await userEvent.click(screen.getByRole('button', { name: 'Mark as defaulted' }));
      await userEvent.click(screen.getByRole('button', { name: 'Confirm default' }));

      expect(actions.markDefaulted).toHaveBeenCalledWith(undefined);
      await waitFor(() => {
        expect(
          screen.queryByRole('dialog', { name: 'Mark loan as defaulted' })
        ).not.toBeInTheDocument();
      });
    });

    it('closes the dialog without calling markDefaulted when cancelled', async () => {
      mockWallet(LENDER_ADDRESS);
      const actions = mockActions();
      render(<LoanActions loan={overdueActiveLoan} />);

      await userEvent.click(screen.getByRole('button', { name: 'Mark as defaulted' }));
      await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));

      expect(actions.markDefaulted).not.toHaveBeenCalled();
      expect(
        screen.queryByRole('dialog', { name: 'Mark loan as defaulted' })
      ).not.toBeInTheDocument();
    });

    it('shows loading state and disables controls while the default request is pending', async () => {
      mockWallet(LENDER_ADDRESS);
      let resolveRequest: ((value: Loan | null) => void) | undefined;
      const markDefaulted = jest.fn(
        () =>
          new Promise<Loan | null>((resolve) => {
            resolveRequest = resolve;
          })
      );
      const spy = jest.spyOn(hook, 'useLoanActions');
      spy.mockReturnValue({
        disburse: jest.fn(),
        repay: jest.fn(),
        markDefaulted,
        cancel: jest.fn(),
        clearError: jest.fn(),
        pending: false,
        error: null,
      });

      const { rerender } = render(<LoanActions loan={overdueActiveLoan} />);
      await userEvent.click(screen.getByRole('button', { name: 'Mark as defaulted' }));

      spy.mockReturnValue({
        disburse: jest.fn(),
        repay: jest.fn(),
        markDefaulted,
        cancel: jest.fn(),
        clearError: jest.fn(),
        pending: true,
        error: null,
      });
      rerender(<LoanActions loan={overdueActiveLoan} />);

      const confirmBtn = screen.getByRole('button', { name: 'Marking as defaulted…' });
      expect(confirmBtn).toBeDisabled();
      expect(confirmBtn).toHaveAttribute('aria-busy', 'true');
      expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
      expect(screen.getByLabelText('Note (optional)')).toBeDisabled();

      resolveRequest?.(null);
    });

    it('displays 403 and 409 API error messages clearly and keeps the dialog open', async () => {
      mockWallet(LENDER_ADDRESS);
      const markDefaulted = jest.fn().mockResolvedValue(null);
      const spy = jest.spyOn(hook, 'useLoanActions');

      spy.mockReturnValue({
        disburse: jest.fn(),
        repay: jest.fn(),
        markDefaulted,
        cancel: jest.fn(),
        clearError: jest.fn(),
        pending: false,
        error: null,
      });

      const { rerender } = render(<LoanActions loan={overdueActiveLoan} />);
      await userEvent.click(screen.getByRole('button', { name: 'Mark as defaulted' }));
      await userEvent.click(screen.getByRole('button', { name: 'Confirm default' }));

      // Simulate 403 Forbidden error from API
      spy.mockReturnValue({
        disburse: jest.fn(),
        repay: jest.fn(),
        markDefaulted,
        cancel: jest.fn(),
        clearError: jest.fn(),
        pending: false,
        error: 'Only the lender can default this loan',
      });
      rerender(<LoanActions loan={overdueActiveLoan} />);

      expect(screen.getByRole('dialog', { name: 'Mark loan as defaulted' })).toBeInTheDocument();
      expect(screen.getByRole('alert')).toHaveTextContent('Only the lender can default this loan');

      // Simulate 409 Conflict error from API
      spy.mockReturnValue({
        disburse: jest.fn(),
        repay: jest.fn(),
        markDefaulted,
        cancel: jest.fn(),
        clearError: jest.fn(),
        pending: false,
        error: 'Cannot default a loan before its due date',
      });
      rerender(<LoanActions loan={overdueActiveLoan} />);

      expect(screen.getByRole('dialog', { name: 'Mark loan as defaulted' })).toBeInTheDocument();
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Cannot default a loan before its due date'
      );
    });
  });
});
