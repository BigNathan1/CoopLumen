import request from 'supertest';
import { Keypair } from '@stellar/stellar-sdk';
import app from '../../../app';
import { db } from '../../../db';
import { createSessionToken } from '../../utils/sessionToken';

jest.mock('../../../db', () => ({
  db: {
    connect: jest.fn().mockResolvedValue(undefined),
    query: jest.fn(),
    transaction: jest.fn(),
  },
}));

const mockDb = db as jest.Mocked<typeof db>;
const communityId = '11111111-1111-4111-8111-111111111111';
const requestId = '22222222-2222-4222-8222-222222222222';
const adminAddr = Keypair.random().publicKey();
const memberAddr = Keypair.random().publicKey();
const applicantAddr = Keypair.random().publicKey();
const otherAddr = Keypair.random().publicKey();

function auth(address: string): string {
  return `Bearer ${createSessionToken(address).token}`;
}

const sampleRequest = {
  id: requestId,
  community_id: communityId,
  stellar_address: applicantAddr,
  message: 'Excited to join the co-op',
  status: 'pending' as const,
  decision_reason: null,
  decided_by: null,
  decided_at: null,
  created_at: '2026-04-01T10:00:00.000Z',
  updated_at: '2026-04-01T10:00:00.000Z',
};

describe('Membership requests API', () => {
  beforeEach(() => {
    jest.resetAllMocks();
  });

  describe('POST /api/v1/communities/:id/membership-requests', () => {
    it('rejects unauthenticated requests with 401', async () => {
      const res = await request(app)
        .post(`/api/v1/communities/${communityId}/membership-requests`)
        .send({ message: 'Please add me' });
      expect(res.status).toBe(401);
    });

    it('creates a pending request and notifies community admins', async () => {
      mockDb.query
        .mockResolvedValueOnce([{ id: communityId, name: 'Solar Co-op' }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([sampleRequest])
        .mockResolvedValueOnce([]);

      const res = await request(app)
        .post(`/api/v1/communities/${communityId}/membership-requests`)
        .set('Authorization', auth(applicantAddr))
        .send({ message: 'Excited to join the co-op' });

      expect(res.status).toBe(201);
      expect(res.body.data).toEqual(sampleRequest);
      expect(mockDb.query).toHaveBeenNthCalledWith(
        4,
        expect.stringContaining("'membership_request'"),
        expect.arrayContaining([communityId, expect.stringContaining('Solar Co-op')])
      );
    });

    it('returns 409 when the caller is already an active member', async () => {
      mockDb.query
        .mockResolvedValueOnce([{ id: communityId, name: 'Solar Co-op' }])
        .mockResolvedValueOnce([{ stellar_address: applicantAddr }]);

      const res = await request(app)
        .post(`/api/v1/communities/${communityId}/membership-requests`)
        .set('Authorization', auth(applicantAddr))
        .send({});

      expect(res.status).toBe(409);
      expect(res.body.error).toMatch(/Already a member/i);
    });

    it('returns 409 when a duplicate pending request exists', async () => {
      mockDb.query
        .mockResolvedValueOnce([{ id: communityId, name: 'Solar Co-op' }])
        .mockResolvedValueOnce([])
        .mockRejectedValueOnce(Object.assign(new Error('duplicate'), { code: '23505' }));

      const res = await request(app)
        .post(`/api/v1/communities/${communityId}/membership-requests`)
        .set('Authorization', auth(applicantAddr))
        .send({});

      expect(res.status).toBe(409);
      expect(res.body.error).toMatch(/pending membership request already exists/i);
    });
  });

  describe('GET /api/v1/communities/:id/membership-requests', () => {
    it('rejects non-admins with 403', async () => {
      mockDb.query.mockResolvedValueOnce([{ role: 'member' }]);

      const res = await request(app)
        .get(`/api/v1/communities/${communityId}/membership-requests`)
        .set('Authorization', auth(memberAddr));

      expect(res.status).toBe(403);
    });

    it('lists requests for admins with status filtering and pagination', async () => {
      mockDb.query
        .mockResolvedValueOnce([{ role: 'admin' }])
        .mockResolvedValueOnce([{ count: 1 }])
        .mockResolvedValueOnce([sampleRequest]);

      const res = await request(app)
        .get(`/api/v1/communities/${communityId}/membership-requests?status=pending`)
        .set('Authorization', auth(adminAddr));

      expect(res.status).toBe(200);
      expect(res.body.data).toEqual([sampleRequest]);
      expect(res.body.meta).toEqual({ total: 1, page: 1, limit: 20, pages: 1, offset: 0 });
    });
  });

  describe('POST /api/v1/communities/:id/membership-requests/:requestId/approve', () => {
    it('rejects non-admins with 403', async () => {
      mockDb.query.mockResolvedValueOnce([{ role: 'member' }]);

      const res = await request(app)
        .post(`/api/v1/communities/${communityId}/membership-requests/${requestId}/approve`)
        .set('Authorization', auth(memberAddr));

      expect(res.status).toBe(403);
    });

    it('approves a pending request, adds the member, and notifies the requester', async () => {
      const approved = { ...sampleRequest, status: 'approved', decided_by: adminAddr };
      const clientQuery = jest
        .fn()
        .mockResolvedValueOnce({ rows: [approved] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] });

      mockDb.query.mockResolvedValueOnce([{ role: 'admin' }]);
      mockDb.transaction.mockImplementation(async (fn) =>
        fn({ query: clientQuery } as unknown as Parameters<typeof fn>[0])
      );

      const res = await request(app)
        .post(`/api/v1/communities/${communityId}/membership-requests/${requestId}/approve`)
        .set('Authorization', auth(adminAddr));

      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe('approved');
      expect(clientQuery).toHaveBeenNthCalledWith(
        2,
        expect.stringContaining('INSERT INTO members'),
        [communityId, applicantAddr]
      );
      // A previously removed admin who rejoins must come back as a plain member.
      expect(clientQuery.mock.calls[1][0]).toMatch(/DO UPDATE SET[^`]*role = 'member'/);
      expect(clientQuery).toHaveBeenNthCalledWith(
        3,
        expect.stringContaining("'membership_request_approved'"),
        expect.arrayContaining([applicantAddr, communityId])
      );
    });
  });

  describe('POST /api/v1/communities/:id/membership-requests/:requestId/decline', () => {
    it('requires a reason', async () => {
      mockDb.query.mockResolvedValueOnce([{ role: 'admin' }]);

      const res = await request(app)
        .post(`/api/v1/communities/${communityId}/membership-requests/${requestId}/decline`)
        .set('Authorization', auth(adminAddr))
        .send({});

      expect(res.status).toBe(400);
    });

    it('declines a pending request with reason and notifies the requester', async () => {
      const declined = {
        ...sampleRequest,
        status: 'declined',
        decision_reason: 'Not in service area',
        decided_by: adminAddr,
      };
      const clientQuery = jest
        .fn()
        .mockResolvedValueOnce({ rows: [declined] })
        .mockResolvedValueOnce({ rows: [] });

      mockDb.query.mockResolvedValueOnce([{ role: 'admin' }]);
      mockDb.transaction.mockImplementation(async (fn) =>
        fn({ query: clientQuery } as unknown as Parameters<typeof fn>[0])
      );

      const res = await request(app)
        .post(`/api/v1/communities/${communityId}/membership-requests/${requestId}/decline`)
        .set('Authorization', auth(adminAddr))
        .send({ reason: 'Not in service area' });

      expect(res.status).toBe(200);
      expect(res.body.data.decision_reason).toBe('Not in service area');
      expect(clientQuery).toHaveBeenNthCalledWith(
        2,
        expect.stringContaining("'membership_request_declined'"),
        expect.arrayContaining([applicantAddr, communityId, 'Not in service area'])
      );
    });
  });

  describe('DELETE /api/v1/communities/:id/membership-requests/:requestId', () => {
    it('rejects withdrawal by someone other than the requester', async () => {
      mockDb.query.mockResolvedValueOnce([sampleRequest]);

      const res = await request(app)
        .delete(`/api/v1/communities/${communityId}/membership-requests/${requestId}`)
        .set('Authorization', auth(otherAddr));

      expect(res.status).toBe(403);
    });

    it('rejects withdrawal when the request is no longer pending', async () => {
      mockDb.query.mockResolvedValueOnce([{ ...sampleRequest, status: 'approved' }]);

      const res = await request(app)
        .delete(`/api/v1/communities/${communityId}/membership-requests/${requestId}`)
        .set('Authorization', auth(applicantAddr));

      expect(res.status).toBe(409);
    });

    it('allows the requester to withdraw their pending request', async () => {
      const withdrawn = { ...sampleRequest, status: 'withdrawn', decided_by: applicantAddr };
      mockDb.query.mockResolvedValueOnce([sampleRequest]).mockResolvedValueOnce([withdrawn]);

      const res = await request(app)
        .delete(`/api/v1/communities/${communityId}/membership-requests/${requestId}`)
        .set('Authorization', auth(applicantAddr));

      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe('withdrawn');
    });
  });
});
