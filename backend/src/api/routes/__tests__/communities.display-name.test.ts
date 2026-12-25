import request from 'supertest';
import { Keypair } from '@stellar/stellar-sdk';
import app from '../../../app';
import { db } from '../../../db';
import { createSessionToken } from '../../utils/sessionToken';
import { setDisplayNameSchema } from '../../schemas/community';

jest.mock('../../../db', () => ({
  db: {
    connect: jest.fn().mockResolvedValue(undefined),
    query: jest.fn(),
    transaction: jest.fn(),
  },
}));

const mockDb = db as jest.Mocked<typeof db>;
const communityId = '11111111-1111-4111-8111-111111111111';
const alice = Keypair.random();
const bob = Keypair.random();
const auth = (kp: Keypair) => `Bearer ${createSessionToken(kp.publicKey()).token}`;

function put(caller: Keypair | null, target: Keypair, body: unknown) {
  const req = request(app).put(
    `/api/v1/communities/${communityId}/members/${target.publicKey()}/display-name`
  );
  if (caller) req.set('Authorization', auth(caller));
  return req.send(body as object);
}

const row = (name: string | null, kp = alice) => ({
  stellar_address: kp.publicKey(),
  role: 'member',
  joined_at: '2026-01-01T00:00:00.000Z',
  display_name: name,
});

beforeEach(() => jest.resetAllMocks());

/** Queries the route itself ran; the audit-log middleware also writes after each mutation. */
const updates = () =>
  mockDb.query.mock.calls.filter(([sql]) => String(sql).includes('UPDATE members'));

describe('setDisplayNameSchema', () => {
  const parse = (displayName: unknown) => setDisplayNameSchema.safeParse({ displayName });

  it('trims and accepts a normal name', () => {
    expect(parse('  Amina O.  ')).toEqual({ success: true, data: { displayName: 'Amina O.' } });
  });

  it('accepts null to clear', () => {
    expect(parse(null).success).toBe(true);
  });

  it('accepts exactly 32 characters and rejects 33', () => {
    expect(parse('a'.repeat(32)).success).toBe(true);
    expect(parse('a'.repeat(33)).success).toBe(false);
  });

  it.each([
    ['empty', ''],
    ['whitespace only', '   '],
    ['newline', 'a\nb'],
    ['NUL', 'a\u0000b'],
    ['bidi override', 'a\u202Eb'],
    ['zero-width space', 'a\u200Bb'],
    ['address look-alike', 'G' + 'A'.repeat(55)],
    ['non-string', 42],
    ['undefined', undefined],
  ])('rejects %s', (_label, value) => {
    expect(parse(value).success).toBe(false);
  });

  it('allows HTML-significant text, which clients escape on render', () => {
    expect(parse('<b>Tom</b>').success).toBe(true);
  });
});

describe('PUT /api/v1/communities/:id/members/:address/display-name', () => {
  it('requires authentication', async () => {
    const res = await put(null, alice, { displayName: 'Alice' });
    expect(res.status).toBe(401);
    expect(mockDb.query).not.toHaveBeenCalled();
  });

  it('lets a member set their own name', async () => {
    mockDb.query.mockResolvedValueOnce([row('Alice')]);

    const res = await put(alice, alice, { displayName: '  Alice  ' });

    expect(res.status).toBe(200);
    expect(res.body.data.display_name).toBe('Alice');
    expect(updates()).toHaveLength(1);
    expect(updates()[0][1]).toEqual(['Alice', communityId, alice.publicKey()]);
  });

  it('lets a member clear their own name', async () => {
    mockDb.query.mockResolvedValueOnce([row(null)]);

    const res = await put(alice, alice, { displayName: null });

    expect(res.status).toBe(200);
    expect(res.body.data.display_name).toBeNull();
  });

  it('returns 404 when the caller is not an active member of the community', async () => {
    mockDb.query.mockResolvedValueOnce([]);
    const res = await put(alice, alice, { displayName: 'Alice' });
    expect(res.status).toBe(404);
  });

  it("forbids a non-admin from changing someone else's name", async () => {
    mockDb.query.mockResolvedValueOnce([{ role: 'member' }]);

    const res = await put(bob, alice, { displayName: null });

    expect(res.status).toBe(403);
    expect(updates()).toHaveLength(0);
  });

  it('forbids a caller who is not in the community at all', async () => {
    mockDb.query.mockResolvedValueOnce([]);
    const res = await put(bob, alice, { displayName: null });
    expect(res.status).toBe(403);
  });

  it("lets an admin clear another member's name", async () => {
    mockDb.query.mockResolvedValueOnce([{ role: 'admin' }]).mockResolvedValueOnce([row(null)]);

    const res = await put(bob, alice, { displayName: null });

    expect(res.status).toBe(200);
    expect(res.body.data.display_name).toBeNull();
    expect(updates()[0][1]).toEqual([null, communityId, alice.publicKey()]);
  });

  it("forbids an admin from setting another member's name", async () => {
    mockDb.query.mockResolvedValueOnce([{ role: 'admin' }]);

    const res = await put(bob, alice, { displayName: 'Impostor' });

    expect(res.status).toBe(403);
    expect(updates()).toHaveLength(0);
  });

  it('rejects an invalid name before touching the database', async () => {
    const res = await put(alice, alice, { displayName: 'x'.repeat(33) });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Validation failed');
    expect(mockDb.query).not.toHaveBeenCalled();
  });

  it('rejects a missing body field', async () => {
    const res = await put(alice, alice, {});
    expect(res.status).toBe(400);
  });

  it('rejects a malformed community id and address', async () => {
    const badId = await request(app)
      .put(`/api/v1/communities/nope/members/${alice.publicKey()}/display-name`)
      .set('Authorization', auth(alice))
      .send({ displayName: 'A' });
    const badAddress = await request(app)
      .put(`/api/v1/communities/${communityId}/members/not-a-key/display-name`)
      .set('Authorization', auth(alice))
      .send({ displayName: 'A' });

    expect(badId.status).toBe(400);
    expect(badAddress.status).toBe(400);
    expect(mockDb.query).not.toHaveBeenCalled();
  });
});

describe('members list exposes display_name', () => {
  it('selects display_name for the list and the single-member lookup', async () => {
    mockDb.query.mockResolvedValueOnce([{ count: 1 }]).mockResolvedValueOnce([row('Alice')]);
    const list = await request(app).get(`/api/v1/communities/${communityId}/members`);
    expect(list.body.data[0].display_name).toBe('Alice');
    expect(mockDb.query.mock.calls[1][0]).toContain('display_name');

    mockDb.query.mockResolvedValueOnce([row('Alice')]);
    const one = await request(app).get(
      `/api/v1/communities/${communityId}/members/${alice.publicKey()}`
    );
    expect(one.body.data.display_name).toBe('Alice');
    expect(mockDb.query.mock.calls[2][0]).toContain('display_name');
  });
});
