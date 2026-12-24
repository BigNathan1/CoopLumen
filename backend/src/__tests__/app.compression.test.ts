import request from 'supertest';
import app from '../app';
import { db } from '../db';

jest.mock('../db', () => ({
  db: {
    connect: jest.fn().mockResolvedValue(undefined),
    ping: jest.fn().mockResolvedValue(true),
    query: jest.fn().mockResolvedValue([]),
    transaction: jest.fn(),
    end: jest.fn().mockResolvedValue(undefined),
  },
}));

jest.mock('../contracts/stellar', () => ({
  StellarService: {
    ping: jest.fn().mockResolvedValue(true),
    getAccountBalance: jest.fn(),
  },
}));

const mockQuery = db.query as jest.Mock;

/** Enough communities that the JSON list is well over the 1 KB threshold. */
function mockCommunityList(count: number): void {
  const rows = Array.from({ length: count }, (_, i) => ({
    id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
    name: `Community ${i}`,
    description: 'A savings group used to exercise response compression.',
    asset_code: 'COOP',
    issuer_public_key: 'G' + 'A'.repeat(55),
    created_at: '2026-01-01T00:00:00.000Z',
  }));
  mockQuery.mockImplementation(async (sql: string) =>
    /COUNT\(\*\)/i.test(sql) ? [{ count: rows.length }] : rows
  );
}

describe('response compression', () => {
  beforeEach(() => mockQuery.mockReset());

  it('gzips a large JSON response when the client accepts gzip', async () => {
    mockCommunityList(30);

    const res = await request(app).get('/api/v1/communities').set('Accept-Encoding', 'gzip');

    expect(res.status).toBe(200);
    expect(res.headers['content-encoding']).toBe('gzip');
    expect(res.body.data).toHaveLength(30);
  });

  it('leaves a large response uncompressed when the client does not accept compression', async () => {
    mockCommunityList(30);

    const res = await request(app).get('/api/v1/communities').set('Accept-Encoding', 'identity');

    expect(res.status).toBe(200);
    expect(res.headers['content-encoding']).toBeUndefined();
  });

  it('does not compress responses under the 1 KB threshold', async () => {
    const res = await request(app).get('/health').set('Accept-Encoding', 'gzip');

    expect(res.headers['content-encoding']).toBeUndefined();
  });
});
