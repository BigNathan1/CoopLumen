import useSWR from 'swr';
import { fetcher } from '@/lib/swr';

export interface OrderBookLevel {
  price: string;
  amount: string;
  price_r?: { n: number; d: number };
}

export interface LastTrade {
  price: string;
  baseAmount: string;
  counterAmount: string;
  timestamp: string;
}

export interface TokenOrderBookData {
  assetCode: string;
  issuer: string;
  bestBid: string | null;
  bestAsk: string | null;
  spread: string | null;
  lastTrade: LastTrade | null;
  bids: OrderBookLevel[];
  asks: OrderBookLevel[];
}

export function useOrderBook(assetCode: string | null, issuer: string | null) {
  const path =
    assetCode && issuer
      ? `/api/v1/tokens/orderbook/${encodeURIComponent(assetCode)}/${encodeURIComponent(issuer)}`
      : null;

  return useSWR<TokenOrderBookData>(path, fetcher, { refreshInterval: 15_000 });
}
