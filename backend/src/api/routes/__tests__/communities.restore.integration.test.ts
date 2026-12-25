/**
 * Integration test: soft delete, "recently deleted" and restore against a real
 * PostgreSQL instance (skipped unless DATABASE_URL is set).
 */

import request from 'supertest';
import { Pool, PoolClient } from 'pg';
import app from '../../../app';
import {
  makeTestPool,
  truncateAll,
  createCommunity,
  createMember,
  TEST_ISSUER_1,
  TEST_MEMBERS,
} from '../../../testing/fixtures';
import { createSessionToken } from '../../utils/sessionToken';

const RUN = Boolean(process.env.DATABASE_URL);
const describeIf = RUN ? describe : describe.skip;

describeIf('community restore integration', () => {
  let pool: Pool;
  let client: PoolClient;

  beforeAll(async () => {
    pool = makeTestPool();
  });
  afterAll(async () => {
    await pool.end();
  });
  beforeEach(async () => {
    client = await pool.connect();
  });
  afterEach(async () => {
    await truncateAll(client);
    client.release();
  });

  const bearer = (address: string) => `Bearer ${createSessionToken(address).token}`;
  const backdate = (id: string, days: number) =>
    client.query(
      `UPDATE communities SET deleted_at = NOW() - ($2 * INTERVAL '1 day') WHERE id = $1`,
      [id, days]
    );

  it('records who deleted a community and lets any admin restore it inside the grace period', async () => {
    const community = await createCommunity(client);
    await createMember(client, community.id, TEST_ISSUER_1, 'admin');
    await createMember(client, community.id, TEST_MEMBERS[0], 'admin');

    await request(app)
      .delete(`/api/v1/communities/${community.id}`)
      .set('Authorization', bearer(TEST_ISSUER_1))
      .expect(200);

    const deleted = await client.query('SELECT deleted_by FROM communities WHERE id = $1', [
      community.id,
    ]);
    expect(deleted.rows[0].deleted_by).toBe(TEST_ISSUER_1);

    const list = await request(app)
      .get('/api/v1/communities/deleted')
      .set('Authorization', bearer(TEST_MEMBERS[0]))
      .expect(200);
    expect(list.body.data.map((c: { id: string }) => c.id)).toEqual([community.id]);

    await request(app)
      .post(`/api/v1/communities/${community.id}/restore`)
      .set('Authorization', bearer(TEST_MEMBERS[0]))
      .expect(200);

    const restored = await client.query(
      'SELECT deleted_at, deleted_by FROM communities WHERE id = $1',
      [community.id]
    );
    expect(restored.rows[0]).toEqual({ deleted_at: null, deleted_by: null });
  });

  it('refuses to restore after the grace period and hides it from the list', async () => {
    const community = await createCommunity(client);
    await createMember(client, community.id, TEST_ISSUER_1, 'admin');
    await backdate(community.id, 31);

    await request(app)
      .post(`/api/v1/communities/${community.id}/restore`)
      .set('Authorization', bearer(TEST_ISSUER_1))
      .expect(410);

    const list = await request(app)
      .get('/api/v1/communities/deleted')
      .set('Authorization', bearer(TEST_ISSUER_1))
      .expect(200);
    expect(list.body.data).toEqual([]);
  });

  it('forbids a non-admin member from restoring', async () => {
    const community = await createCommunity(client);
    await createMember(client, community.id, TEST_ISSUER_1, 'member');
    await backdate(community.id, 1);

    await request(app)
      .post(`/api/v1/communities/${community.id}/restore`)
      .set('Authorization', bearer(TEST_ISSUER_1))
      .expect(403);
  });
});
