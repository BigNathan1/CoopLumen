import request from 'supertest';
import app from '../../../app';
import { db } from '../../../db';

jest.mock('../../../db', () => ({
  db: {
    connect: jest.fn().mockResolvedValue(undefined),
    query: jest.fn(),
    transaction: jest.fn(),
  },
}));

const mockDb = db as jest.Mocked<typeof db>;
const communityId = '11111111-1111-4111-8111-111111111111';
const loanId = '22222222-2222-4222-8222-222222222222';

const loan = {
  id: loanId,
  community_id: communityId,
  borrower_address: 'G' + 'A'.repeat(55),
  lender_address: 'G' + 'B'.repeat(55),
  amount: '100',
  amount_repaid: '0',
  interest_rate: '0',
  borrower_name: 'Amina',
  lender_name: null,
};

beforeEach(() => jest.resetAllMocks());

describe('loan responses carry member display names', () => {
  it('resolves names inside the loan list query, scoped to active members of the same community', async () => {
    mockDb.query.mockResolvedValueOnce([{ count: 1 }]).mockResolvedValueOnce([loan]);

    const res = await request(app).get('/api/v1/loans');

    expect(res.status).toBe(200);
    expect(res.body.data[0]).toEqual(
      expect.objectContaining({ borrower_name: 'Amina', lender_name: null })
    );
    const sql = String(mockDb.query.mock.calls[1][0]);
    expect(sql).toContain('AS borrower_name');
    expect(sql).toContain('AS lender_name');
    expect(sql).toContain('m.community_id = l.community_id');
    expect(sql).toContain('m.deleted_at IS NULL');
  });

  it('includes names on the loan detail response', async () => {
    mockDb.query.mockResolvedValueOnce([loan]).mockResolvedValueOnce([]).mockResolvedValueOnce([]);

    const res = await request(app).get(`/api/v1/loans/${loanId}`);

    expect(res.status).toBe(200);
    expect(res.body.data.borrower_name).toBe('Amina');
    expect(String(mockDb.query.mock.calls[0][0])).toContain('AS borrower_name');
  });
});
