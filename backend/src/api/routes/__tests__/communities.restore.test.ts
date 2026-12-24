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
const admin = Keypair.random();
const member = Keypair.random();

const auth = (kp: Keypair) => `Bearer ${createSessionToken(kp.publicKey()).token}`;
const restore = (kp?: Keypair, id = communityId) => {
  const req = request(app).post(`/api/v1/communities/${id}/restore`);
  return kp ? req.set('Authorization', auth(kp)) : req;
};

beforeEach(() => {
  jest.resetAllMocks();
  delete process.env.COMMUNITY_RESTORE_GRACE_DAYS;
});

describe('POST /api/v1/communities/:id/restore', () => {
  it('requires authentication', async () => {
    const res = await restore();
    expect(res.status).toBe(401);
    expect(mockDb.query).not.toHaveBeenCalled();
  });

  it('rejects a malformed community id', async () => {
    const res = await restore(admin, 'not-a-uuid');
    expect(res.status).toBe(400);
    expect(mockDb.query).not.toHaveBeenCalled();
  });

  it('rejects a non-admin member with 403 and does not touch the community', async () => {
    mockDb.query.mockResolvedValueOnce([{ role: 'member' }]);

    const res = await restore(member);

    expect(res.status).toBe(403);
    expect(
      mockDb.query.mock.calls.filter(([sql]) => String(sql).includes('deleted_at = NULL'))
    ).toHaveLength(0);
  });

  it('restores a community inside the default 30 day grace period', async () => {
    mockDb.query
      .mockResolvedValueOnce([{ role: 'admin' }]) // requireRole
      .mockResolvedValueOnce([{ id: communityId }]); // UPDATE ... RETURNING

    const res = await restore(admin);

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ id: communityId, restored: true });
    const [sql, params] = mockDb.query.mock.calls[1];
    expect(sql).toContain('deleted_at = NULL');
    expect(sql).toContain('deleted_at IS NOT NULL');
    expect(params).toEqual([communityId, 30]);

    const audit = mockDb.query.mock.calls.find(([text]) =>
      String(text).includes('INSERT INTO audit_log')
    );
    expect(audit?.[1]).toEqual(expect.arrayContaining(['community.restored', communityId]));
  });

  it('uses the configured grace period', async () => {
    process.env.COMMUNITY_RESTORE_GRACE_DAYS = '7';
    mockDb.query
      .mockResolvedValueOnce([{ role: 'admin' }])
      .mockResolvedValueOnce([{ id: communityId }]);

    await restore(admin);

    expect(mockDb.query.mock.calls[1][1]).toEqual([communityId, 7]);
  });

  it('returns 410 once the grace period has elapsed', async () => {
    mockDb.query
      .mockResolvedValueOnce([{ role: 'admin' }])
      .mockResolvedValueOnce([]) // nothing inside the window
      .mockResolvedValueOnce([{ deleted_at: '2020-01-01T00:00:00.000Z' }]);

    const res = await restore(admin);

    expect(res.status).toBe(410);
    expect(res.body.error).toContain('30 days');
  });

  it('returns 409 when the community is not deleted', async () => {
    mockDb.query
      .mockResolvedValueOnce([{ role: 'admin' }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ deleted_at: null }]);

    const res = await restore(admin);

    expect(res.status).toBe(409);
    expect(res.body.error).toBe('Community is not deleted');
  });

  it('returns 404 when the community row is gone', async () => {
    mockDb.query
      .mockResolvedValueOnce([{ role: 'admin' }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    const res = await restore(admin);

    expect(res.status).toBe(404);
  });

  it('returns 409 when a live community has taken the name', async () => {
    mockDb.query
      .mockResolvedValueOnce([{ role: 'admin' }])
      .mockRejectedValueOnce(Object.assign(new Error('duplicate key'), { code: '23505' }));

    const res = await restore(admin);

    expect(res.status).toBe(409);
    expect(res.body.error).toContain('already exists');
  });
});

describe('GET /api/v1/communities/deleted', () => {
  it('requires authentication', async () => {
    const res = await request(app).get('/api/v1/communities/deleted');
    expect(res.status).toBe(401);
  });

  it("lists only the caller's admin communities inside the grace period", async () => {
    const row = {
      id: communityId,
      name: 'Savers',
      deleted_at: '2026-12-01T00:00:00.000Z',
      deleted_by: admin.publicKey(),
      restorable_until: '2026-12-31T00:00:00.000Z',
    };
    mockDb.query.mockResolvedValueOnce([row]);

    const res = await request(app)
      .get('/api/v1/communities/deleted')
      .set('Authorization', auth(admin));

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([row]);
    expect(res.body.meta).toEqual({ graceDays: 30 });
    const [sql, params] = mockDb.query.mock.calls[0];
    expect(sql).toContain("m.role = 'admin'");
    expect(sql).toContain('c.deleted_at IS NOT NULL');
    expect(params).toEqual([admin.publicKey(), 30]);
  });

  it('is not shadowed by the /:id route', async () => {
    mockDb.query.mockResolvedValueOnce([]);
    const res = await request(app)
      .get('/api/v1/communities/deleted')
      .set('Authorization', auth(admin));
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([]);
  });
});
