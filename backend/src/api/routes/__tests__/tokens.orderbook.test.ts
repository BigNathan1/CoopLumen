import request from 'supertest';
import { Keypair } from '@stellar/stellar-sdk';
import app from '../../../app';
import * as dex from '../../../contracts/dex';

jest.mock('../../../contracts/dex', () => ({
  getOrderBook: jest.fn(),
  getLastTrade: jest.fn(),
}));

const mockGetOrderBook = dex.getOrderBook as jest.MockedFunction<typeof dex.getOrderBook>;
const mockGetLastTrade = dex.getLastTrade as jest.MockedFunction<typeof dex.getLastTrade>;

describe('GET /api/v1/tokens/orderbook/:assetCode/:issuer', () => {
  const issuer = Keypair.random().publicKey();

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns top 5 bids/asks, best bid/ask, spread, and last trade', async () => {
    const bids = Array.from({ length: 7 }, (_, i) => ({
      price_r: { n: 10 - i, d: 10 },
      price: (1.0 - i * 0.1).toFixed(7),
      amount: String(100 + i),
    }));
    const asks = Array.from({ length: 6 }, (_, i) => ({
      price_r: { n: 12 + i, d: 10 },
      price: (1.2 + i * 0.1).toFixed(7),
      amount: String(50 + i),
    }));

    mockGetOrderBook.mockResolvedValueOnce({
      bids,
      asks,
      base: { asset_type: 'credit_alphanum4', asset_code: 'COOP', asset_issuer: issuer },
      counter: { asset_type: 'native' },
    });
    mockGetLastTrade.mockResolvedValueOnce({
      price: '1.1000000',
      baseAmount: '25.0000000',
      counterAmount: '27.5000000',
      timestamp: '2026-12-20T00:00:00Z',
    });

    const res = await request(app).get(`/api/v1/tokens/orderbook/COOP/${issuer}`);

    expect(res.status).toBe(200);
    expect(res.body.data.bids).toHaveLength(5);
    expect(res.body.data.asks).toHaveLength(5);
    expect(res.body.data.bestBid).toBe('1.0000000');
    expect(res.body.data.bestAsk).toBe('1.2000000');
    expect(res.body.data.spread).toBe('0.2000000');
    expect(res.body.data.lastTrade.price).toBe('1.1000000');
  });

  it('handles empty order books and missing trades gracefully', async () => {
    mockGetOrderBook.mockResolvedValueOnce({
      bids: [],
      asks: [],
      base: { asset_type: 'credit_alphanum4', asset_code: 'COOP', asset_issuer: issuer },
      counter: { asset_type: 'native' },
    });
    mockGetLastTrade.mockResolvedValueOnce(null);

    const res = await request(app).get(`/api/v1/tokens/orderbook/COOP/${issuer}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      bestBid: null,
      bestAsk: null,
      spread: null,
      lastTrade: null,
      bids: [],
      asks: [],
    });
  });

  it('rejects invalid issuer keys with 400', async () => {
    const res = await request(app).get('/api/v1/tokens/orderbook/COOP/invalid-key');
    expect(res.status).toBe(400);
    expect(mockGetOrderBook).not.toHaveBeenCalled();
  });

  it('maps Horizon errors to 502', async () => {
    mockGetOrderBook.mockRejectedValueOnce({
      response: { status: 503, data: { detail: 'Horizon unavailable' } },
    });
    mockGetLastTrade.mockResolvedValueOnce(null);

    const res = await request(app).get(`/api/v1/tokens/orderbook/COOP/${issuer}`);
    expect(res.status).toBe(502);
  });
});
