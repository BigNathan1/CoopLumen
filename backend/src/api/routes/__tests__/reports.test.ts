import request from 'supertest';
import express from 'express';
import { reportsRouter } from '../reports';
import { errorHandler } from '../../middleware/errorHandler';
import { db } from '../../../db';

jest.mock('../../../db', () => ({ db: { query: jest.fn() } }));

jest.mock('../../middleware/auth', () => ({
  ...jest.requireActual('../../middleware/auth'),
  requireAuth: (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (req.headers.authorization !== 'Bearer valid') {
      res.status(401).json({ data: null, error: 'Authentication required' });
      return;
    }
    req.auth = { address: 'GTREASURER' };
    next();
  },
}));

const app = express();
app.use('/api/v1/reports', reportsRouter);
app.use(errorHandler);

const query = db.query as jest.Mock;
const communityId = '11111111-1111-4111-8111-111111111111';
const auth = { Authorization: 'Bearer valid' };

/** Answers each query by the table it reads, so the test does not depend on call order. */
function mockDatabase({ role = 'treasurer', community = true } = {}) {
  query.mockImplementation(async (sql: string) => {
    if (sql.includes('SELECT role FROM members')) return role ? [{ role }] : [];
    if (sql.includes('FROM communities')) {
      return community ? [{ id: communityId, name: 'Village Savers', asset_code: 'VSV' }] : [];
    }
    if (sql.includes('GROUP BY role')) {
      return [
        { role: 'admin', count: 1 },
        { role: 'member', count: 4 },
      ];
    }
    if (sql.includes('FROM transactions_log')) {
      return [
        { action: 'loan_created', count: 2 },
        { action: 'payment_sent', count: 7 },
      ];
    }
    if (sql.includes('FROM loans')) {
      return [
        {
          total_loans: 3,
          active_loans: 1,
          repaid_loans: 1,
          defaulted_loans: 1,
          total_disbursed: '300.0000000',
          total_repaid: '120.0000000',
        },
      ];
    }
    if (sql.includes('FROM payments')) {
      return [{ payment_count: 7, payment_volume: '70.0000000' }];
    }
    return [];
  });
}

describe('GET /api/v1/reports/:communityId', () => {
  beforeEach(() => {
    query.mockReset();
  });

  it('requires authentication', async () => {
    const res = await request(app).get(`/api/v1/reports/${communityId}`);
    expect(res.status).toBe(401);
    expect(query).not.toHaveBeenCalled();
  });

  it('rejects a community id that is not a UUID', async () => {
    const res = await request(app).get('/api/v1/reports/not-a-uuid').set(auth);
    expect(res.status).toBe(400);
    expect(res.body.data).toBeNull();
    expect(res.body.meta.errors[0].path).toBe('communityId');
  });

  it('rejects a malformed or inverted period', async () => {
    mockDatabase();
    const bad = await request(app).get(`/api/v1/reports/${communityId}?from=yesterday`).set(auth);
    expect(bad.status).toBe(400);

    const inverted = await request(app)
      .get(`/api/v1/reports/${communityId}?from=2026-02-01&to=2026-01-01`)
      .set(auth);
    expect(inverted.status).toBe(400);
    expect(inverted.body.meta.errors[0].path).toBe('to');
  });

  it('forbids a plain member', async () => {
    mockDatabase({ role: 'member' });
    const res = await request(app).get(`/api/v1/reports/${communityId}`).set(auth);
    expect(res.status).toBe(403);
    expect(res.body.data).toBeNull();
  });

  it('returns 404 for an unknown community', async () => {
    mockDatabase({ community: false });
    const res = await request(app).get(`/api/v1/reports/${communityId}`).set(auth);
    expect(res.status).toBe(404);
    expect(res.body.error).toBe('Community not found');
  });

  it('returns the summary report for a treasurer', async () => {
    mockDatabase();
    const res = await request(app)
      .get(`/api/v1/reports/${communityId}?from=2026-01-01T00:00:00Z&to=2026-01-31T00:00:00Z`)
      .set(auth);

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      community: { id: communityId, name: 'Village Savers', asset_code: 'VSV' },
      period: { from: '2026-01-01T00:00:00.000Z', to: '2026-01-31T00:00:00.000Z' },
      members: { total: 5, by_role: { admin: 1, member: 4 } },
      loans: expect.objectContaining({ total_loans: 3, total_disbursed: '300.0000000' }),
      payments: { payment_count: 7, payment_volume: '70.0000000' },
      activity: [
        { action: 'loan_created', count: 2 },
        { action: 'payment_sent', count: 7 },
      ],
    });
  });

  it('defaults to the 30 days ending now', async () => {
    mockDatabase({ role: 'admin' });
    const res = await request(app).get(`/api/v1/reports/${communityId}`).set(auth);

    expect(res.status).toBe(200);
    const { from, to } = res.body.data.period;
    const days = (Date.parse(to) - Date.parse(from)) / 86_400_000;
    expect(days).toBeCloseTo(30, 5);
  });

  it('passes a database failure to the error handler', async () => {
    query.mockImplementation(async (sql: string) => {
      if (sql.includes('SELECT role FROM members')) return [{ role: 'admin' }];
      throw new Error('db down');
    });
    const res = await request(app).get(`/api/v1/reports/${communityId}`).set(auth);
    expect(res.status).toBe(500);
  });
});
