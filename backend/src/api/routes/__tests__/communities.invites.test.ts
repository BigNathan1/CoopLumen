import request from 'supertest';
import { Keypair } from '@stellar/stellar-sdk';
import app from '../../../app';
import { db } from '../../../db';
import { createSessionToken } from '../../utils/sessionToken';
import { hashInviteToken } from '../../utils/inviteToken';

jest.mock('../../../db', () => ({
  db: {
    connect: jest.fn().mockResolvedValue(undefined),
    query: jest.fn(),
    transaction: jest.fn(),
  },
}));

const mockDb = db as jest.Mocked<typeof db>;
const communityId = '11111111-1111-4111-8111-111111111111';
const inviteId = '33333333-3333-4333-8333-333333333333';
const adminAddr = Keypair.random().publicKey();
const memberAddr = Keypair.random().publicKey();
const joinerAddr = Keypair.random().publicKey();

function auth(address: string): string {
  return `Bearer ${createSessionToken(address).token}`;
}

describe('Community invite links API', () => {
  beforeEach(() => {
    jest.resetAllMocks();
  });

  it('stores only a SHA-256 hash when an admin creates an invite', async () => {
    mockDb.query
      .mockResolvedValueOnce([{ role: 'admin' }])
      .mockResolvedValueOnce([{ id: communityId }])
      .mockResolvedValueOnce([
        {
          id: inviteId,
          community_id: communityId,
          created_by: adminAddr,
          max_uses: 5,
          uses_count: 0,
          expires_at: null,
          revoked_at: null,
          revoked_by: null,
          created_at: '2026-04-01T00:00:00.000Z',
        },
      ]);

    const res = await request(app)
      .post(`/api/v1/communities/${communityId}/invites`)
      .set('Authorization', auth(adminAddr))
      .send({ maxUses: 5, expiresInHours: 48 });

    expect(res.status).toBe(201);
    const rawToken = res.body.data.token as string;
    expect(rawToken.length).toBeGreaterThanOrEqual(20);
    expect(res.body.data.token_hash).toBeUndefined();

    const insertCall = mockDb.query.mock.calls[2];
    const params = insertCall[1] as unknown[];
    expect(params[1]).toBe(hashInviteToken(rawToken));
    expect(params[1]).not.toBe(rawToken);
  });

  it('rejects non-admins from creating invites with 403', async () => {
    mockDb.query.mockResolvedValueOnce([{ role: 'member' }]);

    const res = await request(app)
      .post(`/api/v1/communities/${communityId}/invites`)
      .set('Authorization', auth(memberAddr))
      .send({});

    expect(res.status).toBe(403);
  });

  it('revokes an invite as an admin', async () => {
    mockDb.query
      .mockResolvedValueOnce([{ role: 'admin' }])
      .mockResolvedValueOnce([{ id: inviteId, revoked_at: '2026-04-02T00:00:00.000Z' }]);

    const res = await request(app)
      .delete(`/api/v1/communities/${communityId}/invites/${inviteId}`)
      .set('Authorization', auth(adminAddr));

    expect(res.status).toBe(200);
    expect(res.body.data.revoked_at).toBeTruthy();
  });

  it('rejects redeeming an expired invite with 410', async () => {
    const clientQuery = jest
      .fn()
      .mockResolvedValueOnce({ rows: [{ id: communityId, settings: {} }] })
      .mockResolvedValueOnce({
        rows: [
          {
            id: inviteId,
            max_uses: 5,
            uses_count: 0,
            expires_at: '2020-01-01T00:00:00.000Z',
            revoked_at: null,
          },
        ],
      });
    mockDb.transaction.mockImplementation(async (fn) =>
      fn({ query: clientQuery } as unknown as Parameters<typeof fn>[0])
    );

    const res = await request(app)
      .post(`/api/v1/communities/${communityId}/invites/redeem`)
      .set('Authorization', auth(joinerAddr))
      .send({ token: 'a_valid_length_random_token_123' });

    expect(res.status).toBe(410);
    expect(res.body.error).toMatch(/expired/i);
  });

  it('rejects redeeming a revoked invite with 410', async () => {
    const clientQuery = jest
      .fn()
      .mockResolvedValueOnce({ rows: [{ id: communityId, settings: {} }] })
      .mockResolvedValueOnce({
        rows: [
          {
            id: inviteId,
            max_uses: 5,
            uses_count: 0,
            expires_at: null,
            revoked_at: '2026-04-01T00:00:00.000Z',
          },
        ],
      });
    mockDb.transaction.mockImplementation(async (fn) =>
      fn({ query: clientQuery } as unknown as Parameters<typeof fn>[0])
    );

    const res = await request(app)
      .post(`/api/v1/communities/${communityId}/invites/redeem`)
      .set('Authorization', auth(joinerAddr))
      .send({ token: 'a_valid_length_random_token_123' });

    expect(res.status).toBe(410);
    expect(res.body.error).toMatch(/revoked/i);
  });

  it('rejects redeeming an invite that hit its use limit with 410', async () => {
    const clientQuery = jest
      .fn()
      .mockResolvedValueOnce({ rows: [{ id: communityId, settings: {} }] })
      .mockResolvedValueOnce({
        rows: [
          {
            id: inviteId,
            max_uses: 2,
            uses_count: 2,
            expires_at: null,
            revoked_at: null,
          },
        ],
      });
    mockDb.transaction.mockImplementation(async (fn) =>
      fn({ query: clientQuery } as unknown as Parameters<typeof fn>[0])
    );

    const res = await request(app)
      .post(`/api/v1/communities/${communityId}/invites/redeem`)
      .set('Authorization', auth(joinerAddr))
      .send({ token: 'a_valid_length_random_token_123' });

    expect(res.status).toBe(410);
    expect(res.body.error).toMatch(/use limit/i);
  });

  it('rejects reuse by an existing active member with 409', async () => {
    const clientQuery = jest
      .fn()
      .mockResolvedValueOnce({ rows: [{ id: communityId, settings: {} }] })
      .mockResolvedValueOnce({
        rows: [
          {
            id: inviteId,
            max_uses: 5,
            uses_count: 0,
            expires_at: null,
            revoked_at: null,
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [{ stellar_address: joinerAddr }] });
    mockDb.transaction.mockImplementation(async (fn) =>
      fn({ query: clientQuery } as unknown as Parameters<typeof fn>[0])
    );

    const res = await request(app)
      .post(`/api/v1/communities/${communityId}/invites/redeem`)
      .set('Authorization', auth(joinerAddr))
      .send({ token: 'a_valid_length_random_token_123' });

    expect(res.status).toBe(409);
  });

  it('joins a new user and increments uses_count for a valid invite', async () => {
    const clientQuery = jest
      .fn()
      .mockResolvedValueOnce({ rows: [{ id: communityId, settings: {} }] })
      .mockResolvedValueOnce({
        rows: [
          {
            id: inviteId,
            max_uses: 5,
            uses_count: 0,
            expires_at: null,
            revoked_at: null,
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [{ stellar_address: joinerAddr, role: 'member', joined_at: '2026-04-01T00:00:00Z' }],
      });
    mockDb.transaction.mockImplementation(async (fn) =>
      fn({ query: clientQuery } as unknown as Parameters<typeof fn>[0])
    );

    const res = await request(app)
      .post(`/api/v1/communities/${communityId}/invites/redeem`)
      .set('Authorization', auth(joinerAddr))
      .send({ token: 'a_valid_length_random_token_123' });

    expect(res.status).toBe(200);
    expect(res.body.data.mode).toBe('join');
    expect(clientQuery).toHaveBeenNthCalledWith(
      4,
      expect.stringContaining('uses_count = uses_count + 1'),
      [inviteId]
    );
    // Settings live in community_settings, not on communities.
    expect(clientQuery.mock.calls[0][0]).toContain('LEFT JOIN community_settings');
    // A removed admin joining through a link comes back as a plain member.
    expect(clientQuery).toHaveBeenCalledWith(
      expect.stringMatching(/DO UPDATE SET deleted_at = NULL, role = 'member'/),
      [communityId, joinerAddr]
    );
  });

  it('creates a membership request when community inviteMode is request', async () => {
    const clientQuery = jest
      .fn()
      .mockResolvedValueOnce({ rows: [{ id: communityId, settings: { inviteMode: 'request' } }] })
      .mockResolvedValueOnce({
        rows: [
          {
            id: inviteId,
            max_uses: 5,
            uses_count: 0,
            expires_at: null,
            revoked_at: null,
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [{ id: 'req-1', status: 'pending', stellar_address: joinerAddr }],
      });
    mockDb.transaction.mockImplementation(async (fn) =>
      fn({ query: clientQuery } as unknown as Parameters<typeof fn>[0])
    );

    const res = await request(app)
      .post(`/api/v1/communities/${communityId}/invites/redeem`)
      .set('Authorization', auth(joinerAddr))
      .send({ token: 'a_valid_length_random_token_123' });

    expect(res.status).toBe(201);
    expect(res.body.data.mode).toBe('request');
  });
});
