import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { requestRaw } from '@/lib/api';
import { TokenSwapForm } from '../TokenSwapForm';

jest.mock('@/lib/api', () => {
  const actual = jest.requireActual('@/lib/api');
  return { ...actual, requestRaw: jest.fn() };
});

const mockRequestRaw = requestRaw as jest.MockedFunction<typeof requestRaw>;
const ISSUER = `G${'A'.repeat(55)}`;
const SENDER = `G${'B'.repeat(55)}`;

describe('TokenSwapForm', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('shows a loading state while fetching a swap quote', () => {
    mockRequestRaw.mockReturnValue(new Promise(() => {}));

    render(<TokenSwapForm assetCode="COOP" assetIssuer={ISSUER} senderPublicKey={SENDER} />);
    fireEvent.change(screen.getByLabelText('Amount (COOP)'), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Get quote' }));

    expect(screen.getByText('Loading swap quote')).toBeInTheDocument();
    expect(screen.getByText('Fetching quote…')).toBeInTheDocument();
  });

  it('shows the quote and builds a pathPaymentStrictSend swap transaction', async () => {
    const onBuiltXdr = jest.fn().mockResolvedValue(undefined);
    mockRequestRaw
      .mockResolvedValueOnce({
        data: {
          sourceAsset: { code: 'COOP', issuer: ISSUER },
          destAsset: { code: 'XLM' },
          sourceAmount: '10',
          destinationAmount: '50.0000000',
          minDestinationAmount: '49.7500000',
          slippageBps: 50,
          path: [],
        },
      })
      .mockResolvedValueOnce({ data: { xdr: 'unsigned-swap-xdr' } });

    render(
      <TokenSwapForm
        assetCode="COOP"
        assetIssuer={ISSUER}
        senderPublicKey={SENDER}
        onBuiltXdr={onBuiltXdr}
      />
    );

    fireEvent.change(screen.getByLabelText('Amount (COOP)'), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Get quote' }));

    expect(await screen.findByText('Estimated received: 50.0000000 XLM')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Sign swap' }));

    await waitFor(() => {
      expect(onBuiltXdr).toHaveBeenCalledWith('unsigned-swap-xdr', expect.any(Object));
    });
    expect(
      screen.getByText('Swap transaction ready: min received 49.7500000 XLM.')
    ).toBeInTheDocument();
  });

  it('renders an empty state when there is no market path', async () => {
    mockRequestRaw.mockResolvedValueOnce({ data: null, meta: { emptyReason: 'no_path' } });

    render(<TokenSwapForm assetCode="COOP" assetIssuer={ISSUER} senderPublicKey={SENDER} />);
    fireEvent.change(screen.getByLabelText('Amount (COOP)'), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Get quote' }));

    expect(await screen.findByText('No market available')).toBeInTheDocument();
  });

  it('renders an error alert when quoting fails', async () => {
    mockRequestRaw.mockRejectedValueOnce(new Error('Horizon unavailable'));

    render(<TokenSwapForm assetCode="COOP" assetIssuer={ISSUER} senderPublicKey={SENDER} />);
    fireEvent.change(screen.getByLabelText('Amount (COOP)'), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Get quote' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Horizon unavailable');
  });
});
