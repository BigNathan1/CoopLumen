import request from 'supertest';
import app from '../../../app';
import { db } from '../../../db';

jest.mock('../../../contracts/transactions', () => ({
  submitSignedXdr: jest.fn(),
}));

jest.mock('../../../db', () => ({
  db: {
    connect: jest.fn().mockResolvedValue(undefined),
    query: jest.fn(),
    transaction: jest.fn(),
  },
}));

const mockDb = db as jest.Mocked<typeof db>;
const validUUID = '550e8400-e29b-41d4-a716-446655440000';
const validRequestID = '660e8400-e29b-41d4-a716-446655440000';
const validStellarAddress = 'GDB7QUZ7Z4C6C7DYXU4EB3OG4GLH5HSZX75QW2IQ3YSNKMGHWEJ5FCF6';

beforeEach(() => {
  jest.resetAllMocks();
});

describe('MultiSig Endpoint Handlers', () => {
  describe('GET /api/v1/multisig/:communityId', () => {
    it('returns 200 with list of requests when queried at /api/v1/multisig/:communityId', async () => {
      const mockRequests = [
        {
          id: validRequestID,
          community_id: validUUID,
          proposer_address: validStellarAddress,
          action: 'payment',
          title: 'Disburse Community Funds',
          description: 'Batch payout to members',
          payload: { recipients: [] },
          transaction_xdr: 'AAAA...',
          required_signatures: 2,
          current_signatures: 1,
          status: 'pending',
          stellar_tx_hash: null,
          rejection_reason: null,
          expires_at: null,
          executed_at: null,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
      ];

      mockDb.query
        .mockResolvedValueOnce([{ id: validUUID }]) // community check
        .mockResolvedValueOnce([{ total: '1' }]) // count query
        .mockResolvedValueOnce(mockRequests); // data query

      const res = await request(app).get(`/api/v1/multisig/${validUUID}`);
      expect(res.status).toBe(200);
      expect(res.body.data).toEqual(mockRequests);
      expect(res.body.meta).toEqual(expect.objectContaining({ total: 1, page: 1, limit: 20 }));
    });
  });

  describe('GET /api/v1/multisig/community/:communityId', () => {
    it('returns 400 when :communityId is not a valid UUID', async () => {
      const res = await request(app).get('/api/v1/multisig/community/invalid-uuid');
      expect(res.status).toBe(400);
      expect(res.body.error).toBe('Validation failed');
    });

    it('returns 404 when community does not exist', async () => {
      mockDb.query.mockResolvedValueOnce([]);
      const res = await request(app).get(`/api/v1/multisig/community/${validUUID}`);
      expect(res.status).toBe(404);
      expect(res.body.error).toBe('Community not found');
    });

    it('returns 200 with list of requests for a valid community', async () => {
      const mockRequests = [
        {
          id: validRequestID,
          community_id: validUUID,
          proposer_address: validStellarAddress,
          action: 'payment',
          title: 'Disburse Community Funds',
          description: 'Batch payout to members',
          payload: { recipients: [] },
          transaction_xdr: 'AAAA...',
          required_signatures: 2,
          current_signatures: 1,
          status: 'pending',
          stellar_tx_hash: null,
          rejection_reason: null,
          expires_at: null,
          executed_at: null,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
      ];

      mockDb.query
        .mockResolvedValueOnce([{ id: validUUID }]) // community check
        .mockResolvedValueOnce([{ total: '1' }]) // count query
        .mockResolvedValueOnce(mockRequests); // data query

      const res = await request(app).get(`/api/v1/multisig/community/${validUUID}`);
      expect(res.status).toBe(200);
      expect(res.body.data).toEqual(mockRequests);
      expect(res.body.meta).toEqual(expect.objectContaining({ total: 1, page: 1, limit: 20 }));
    });
  });

  describe('GET /api/v1/multisig/requests/:id', () => {
    it('returns 404 when request is not found', async () => {
      mockDb.query.mockResolvedValueOnce([]);
      const res = await request(app).get(`/api/v1/multisig/requests/${validRequestID}`);
      expect(res.status).toBe(404);
      expect(res.body.error).toBe('MultiSig request not found');
    });

    it('returns 200 with request details', async () => {
      const mockRequest = {
        id: validRequestID,
        title: 'MultiSig Proposal',
        status: 'pending',
      };
      const approvals = [{ signer_address: validStellarAddress, approved_at: '2026-01-01' }];
      mockDb.query.mockResolvedValueOnce([mockRequest]).mockResolvedValueOnce(approvals);

      const res = await request(app).get(`/api/v1/multisig/requests/${validRequestID}`);
      expect(res.status).toBe(200);
      expect(res.body.data).toEqual({ ...mockRequest, approvals });
    });
  });

  // Every write requires a signed-in co-signer. The authorization rules
  // themselves (roles, signatures, thresholds) are covered against a real
  // database in multisig.authorization.integration.test.ts.
  describe('writes require authentication', () => {
    it.each([
      `/api/v1/multisig/community/${validUUID}`,
      '/api/v1/multisig/propose',
      `/api/v1/multisig/requests/${validRequestID}/approve`,
      `/api/v1/multisig/requests/${validRequestID}/reject`,
      `/api/v1/multisig/requests/${validRequestID}/execute`,
      `/api/v1/multisig/${validRequestID}/sign`,
      `/api/v1/multisig/${validRequestID}/reject`,
      `/api/v1/multisig/${validRequestID}/execute`,
    ])('POST %s returns 401 without a session and touches no data', async (path) => {
      const res = await request(app).post(path).send({ signed_xdr: 'AAAA', reason: 'x' });
      expect(res.status).toBe(401);
      expect(mockDb.query).not.toHaveBeenCalled();
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });
  });
});
