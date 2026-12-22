import { render, screen, within } from '@testing-library/react';
import { TokenOrderBook } from '../TokenOrderBook';
import * as orderBookHook from '@/hooks/useOrderBook';

type HookReturn = ReturnType<typeof orderBookHook.useOrderBook>;

function mockBook(value: Partial<HookReturn>) {
  return jest.spyOn(orderBookHook, 'useOrderBook').mockReturnValue(value as HookReturn);
}

const ISSUER = 'G' + 'A'.repeat(55);

describe('TokenOrderBook', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('shows a loading skeleton while fetching market data', () => {
    mockBook({ data: undefined, error: undefined, isLoading: true });
    render(<TokenOrderBook assetCode="COOP" issuer={ISSUER} />);

    expect(screen.getByRole('status')).toHaveTextContent('Loading order book');
  });

  it('shows an error alert when the request fails', () => {
    mockBook({ data: undefined, error: new Error('Horizon unavailable'), isLoading: false });
    render(<TokenOrderBook assetCode="COOP" issuer={ISSUER} />);

    expect(screen.getByRole('alert')).toHaveTextContent('Horizon unavailable');
  });

  it('renders a graceful empty state when there are no offers or trades', () => {
    mockBook({
      data: {
        assetCode: 'COOP',
        issuer: ISSUER,
        bestBid: null,
        bestAsk: null,
        spread: null,
        lastTrade: null,
        bids: [],
        asks: [],
      },
      error: undefined,
      isLoading: false,
    });
    render(<TokenOrderBook assetCode="COOP" issuer={ISSUER} />);

    expect(screen.getByText('No open orders')).toBeInTheDocument();
  });

  it('renders best bid, best ask, spread, last trade, and top 5 levels on each side', () => {
    const bids = Array.from({ length: 6 }, (_, i) => ({
      price: (1.0 - i * 0.05).toFixed(4),
      amount: String(100 + i),
    }));
    const asks = Array.from({ length: 6 }, (_, i) => ({
      price: (1.2 + i * 0.05).toFixed(4),
      amount: String(50 + i),
    }));

    mockBook({
      data: {
        assetCode: 'COOP',
        issuer: ISSUER,
        bestBid: '1.0000',
        bestAsk: '1.2000',
        spread: '0.2000',
        lastTrade: {
          price: '1.1500',
          baseAmount: '10',
          counterAmount: '11.5',
          timestamp: '2026-12-20T00:00:00Z',
        },
        bids,
        asks,
      },
      error: undefined,
      isLoading: false,
    });

    render(<TokenOrderBook assetCode="COOP" issuer={ISSUER} />);

    expect(screen.getByText('0.2000')).toBeInTheDocument();
    expect(screen.getByText('1.1500')).toBeInTheDocument();
    expect(
      within(screen.getByRole('list', { name: 'Bids' })).getAllByRole('listitem')
    ).toHaveLength(5);
    expect(
      within(screen.getByRole('list', { name: 'Asks' })).getAllByRole('listitem')
    ).toHaveLength(5);
  });
});
