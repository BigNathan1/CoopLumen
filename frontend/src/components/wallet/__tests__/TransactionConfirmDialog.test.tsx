import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { LocaleProvider } from '@/hooks/useLocale';
import { api } from '@/lib/api';
import { TransactionConfirmDialog, type XdrTransactionDetails } from '../TransactionConfirmDialog';

jest.mock('@/lib/api', () => ({
  api: {
    post: jest.fn(),
  },
}));

const mockPost = api.post as jest.Mock;
const TESTNET = 'Test SDF Network ; September 2015';
const MAINNET = 'Public Global Stellar Network ; September 2015';
const SOURCE = 'G' + 'A'.repeat(55);
const DEST = 'G' + 'B'.repeat(55);
const ISSUER = 'G' + 'C'.repeat(55);

function makeDetails(overrides: Partial<XdrTransactionDetails> = {}): XdrTransactionDetails {
  return {
    envelopeType: 'transaction',
    hash: 'abc123',
    networkPassphrase: TESTNET,
    sourceAccount: SOURCE,
    sequence: '42',
    fee: '100',
    feeXlm: '0.0000100',
    memo: { type: 'text', value: 'Group savings' },
    timeBounds: null,
    operationCount: 1,
    operations: [
      {
        index: 0,
        type: 'payment',
        sourceAccount: null,
        asset: `ECOLGS:${ISSUER}`,
        amount: '50.0000000',
        destination: DEST,
        summary: 'Send 50.0000000 ECOLGS (GCCC...CCCC) to GBBB...BBBB',
      },
    ],
    signatureCount: 0,
    signatureHints: [],
    summary: 'Send 50.0000000 ECOLGS (GCCC...CCCC) to GBBB...BBBB (memo: Group savings)',
    ...overrides,
  };
}

function renderDialog(
  props: Partial<React.ComponentProps<typeof TransactionConfirmDialog>> = {},
  locale: 'en' | 'sw' = 'en'
) {
  const onConfirm = props.onConfirm ?? jest.fn();
  const onCancel = props.onCancel ?? jest.fn();

  render(
    <LocaleProvider defaultLocale={locale}>
      <TransactionConfirmDialog
        isOpen={true}
        xdr="AAAA_TEST_XDR"
        expectedNetwork="TESTNET"
        onConfirm={onConfirm}
        onCancel={onCancel}
        {...props}
      />
    </LocaleProvider>
  );

  return { onConfirm, onCancel };
}

describe('TransactionConfirmDialog', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('shows a loading state while decoding and keeps Confirm disabled', async () => {
    let resolveDecode!: (value: XdrTransactionDetails) => void;
    mockPost.mockReturnValueOnce(
      new Promise<XdrTransactionDetails>((resolve) => {
        resolveDecode = resolve;
      })
    );

    renderDialog();

    expect(screen.getByText('Decoding transaction details…')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirm and sign' })).toBeDisabled();

    resolveDecode(makeDetails());
    expect(await screen.findByText('Operations (1)')).toBeInTheDocument();
  });

  it('renders source, payment operation, memo, fee, and network and confirms signing', async () => {
    mockPost.mockResolvedValueOnce(makeDetails());
    const { onConfirm, onCancel } = renderDialog();

    expect(await screen.findByText('Payment')).toBeInTheDocument();
    expect(screen.getByText('0.0000100 XLM (100 stroops)')).toBeInTheDocument();
    expect(screen.getByText('text: Group savings')).toBeInTheDocument();
    expect(screen.getByText(`ECOLGS:${ISSUER}`)).toBeInTheDocument();
    expect(screen.getByText('50.0000000')).toBeInTheDocument();
    expect(screen.getByText('Testnet')).toBeInTheDocument();
    expect(screen.queryByText('Network mismatch')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Confirm and sign' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('renders a decode error with retry and keeps Confirm disabled', async () => {
    mockPost
      .mockRejectedValueOnce(new Error('XDR is not valid base64.'))
      .mockResolvedValueOnce(makeDetails());

    renderDialog();

    expect(await screen.findByText('XDR is not valid base64.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirm and sign' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.getByText('Payment')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Confirm and sign' })).toBeEnabled();
  });

  it('warns when the transaction network passphrase does not match the app network', async () => {
    mockPost.mockResolvedValueOnce(makeDetails({ networkPassphrase: MAINNET }));

    renderDialog({ expectedNetwork: 'TESTNET' });

    expect(await screen.findByText('Network mismatch')).toBeInTheDocument();
    expect(
      screen.getByText(/This transaction targets Mainnet, but CoopLumen is configured for Testnet/)
    ).toBeInTheDocument();
  });

  it('displays changeTrust, pathPaymentStrictSend, and unknown operation types clearly', async () => {
    mockPost.mockResolvedValueOnce(
      makeDetails({
        operationCount: 3,
        memo: { type: 'none', value: null },
        operations: [
          {
            index: 0,
            type: 'changeTrust',
            sourceAccount: null,
            asset: `ECOLGS:${ISSUER}`,
            limit: '1000',
            summary: 'Trust ECOLGS (GCCC...CCCC) up to 1000',
          },
          {
            index: 1,
            type: 'pathPaymentStrictSend',
            sourceAccount: null,
            asset: `ECOLGS:${ISSUER}`,
            amount: '25.0000000',
            destination: DEST,
            summary: 'Path payment of 25.0000000 XLM to GBBB...BBBB as ECOLGS (GCCC...CCCC)',
          },
          {
            index: 2,
            type: 'clawback',
            sourceAccount: ISSUER,
            summary: 'clawback operation',
          },
        ],
      })
    );

    renderDialog();

    expect(await screen.findByText('Change trustline')).toBeInTheDocument();
    expect(screen.getByText('Path payment (strict send)')).toBeInTheDocument();
    expect(screen.getByText('Unknown operation (clawback)')).toBeInTheDocument();
    expect(screen.getByText('Operations (3)')).toBeInTheDocument();
    expect(screen.getByText('None')).toBeInTheDocument();
  });

  it('renders localized Swahili copy when active locale is sw', async () => {
    mockPost.mockResolvedValueOnce(makeDetails());

    renderDialog({}, 'sw');

    expect(await screen.findByText('Kagua muamala')).toBeInTheDocument();
    expect(screen.getByText('Malipo')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Thibitisha na saini' })).toBeInTheDocument();
  });
});
