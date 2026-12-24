/**
 * Integration test: role, member and community actions write one audit_log
 * entry each, with actor, target, community, request id and before/after.
 * Runs against a real PostgreSQL instance (skipped without DATABASE_URL).
 */

import request from 'supertest';
import { Keypair } from '@stellar/stellar-sdk';
import { Pool, PoolClient } from 'pg';
import app from '../../../app';
import { db } from '../../../db';
import {
  makeTestPool,
  truncateAll,
  createCommunity,
  createMember,
} from '../../../testing/fixtures';
import { createSessionToken } from '../../utils/sessionToken';

const RUN = Boolean(process.env.DATABASE_URL);
const describeIf = RUN ? describe : describe.skip;

interface AuditRow {
  actor_address: string | null;
  action: string;
  resource_type: string;
  resource_id: string | null;
  community_id: string | null;
  request_id: string | null;
  before_state: Record<string, unknown> | null;
  after_state: Record<string, unknown> | null;
}

describeIf('audit_log entries for role and community actions (integration)', () => {
  let pool: Pool;
  let client: PoolClient;
  const admin = Keypair.random().publicKey();
  const newcomer = Keypair.random().publicKey();
  let communityId: string;

  const bearer = (address: string): string => `Bearer ${createSessionToken(address).token}`;

  async function entries(action: string): Promise<AuditRow[]> {
    const { rows } = await pool.query<AuditRow>(
      `SELECT actor_address, action, resource_type, resource_id, community_id, request_id,
              before_state, after_state
         FROM audit_log WHERE action = $1 ORDER BY created_at`,
      [action]
    );
    return rows;
  }

  beforeAll(() => {
    pool = makeTestPool();
  });

  afterAll(async () => {
    await pool.end();
    await db.end();
  });

  beforeEach(async () => {
    client = await pool.connect();
    const community = await createCommunity(client, {
      name: 'Audit DAO',
      issuerPublicKey: admin,
      assetIssuer: admin,
    });
    communityId = community.id;
    await createMember(client, communityId, admin, 'admin');
  });

  afterEach(async () => {
    await truncateAll(client);
    client.release();
  });

  it('records member added, role changed and removed', async () => {
    const base = `/api/v1/communities/${communityId}/members`;

    await request(app)
      .post(base)
      .set('Authorization', bearer(admin))
      .set('x-request-id', 'integration-added-1')
      .send({ stellarAddress: newcomer, role: 'member' })
      .expect(201);
    await request(app)
      .put(`${base}/${newcomer}`)
      .set('Authorization', bearer(admin))
      .send({ role: 'treasurer' })
      .expect(200);
    await request(app)
      .delete(`${base}/${newcomer}`)
      .set('Authorization', bearer(admin))
      .expect(200);

    const [added] = await entries('member.added');
    expect(added).toMatchObject({
      actor_address: admin,
      resource_type: 'member',
      resource_id: newcomer,
      community_id: communityId,
      request_id: 'integration-added-1',
      after_state: { role: 'member' },
    });

    const [changed] = await entries('member.role_changed');
    expect(changed).toMatchObject({
      actor_address: admin,
      resource_id: newcomer,
      community_id: communityId,
      before_state: { role: 'member' },
      after_state: { role: 'treasurer' },
    });
    expect(changed.request_id).toEqual(expect.any(String));

    const [removed] = await entries('member.removed');
    expect(removed).toMatchObject({
      actor_address: admin,
      resource_id: newcomer,
      community_id: communityId,
      before_state: { role: 'treasurer' },
      after_state: { removed: true },
    });
  });

  it('records community updated with before and after', async () => {
    await request(app)
      .put(`/api/v1/communities/${communityId}`)
      .set('Authorization', bearer(admin))
      .send({ description: 'Now with a description', settings: { quorum: 0.6 } })
      .expect(200);

    const [updated] = await entries('community.updated');
    expect(updated).toMatchObject({
      actor_address: admin,
      resource_type: 'community',
      resource_id: communityId,
      community_id: communityId,
      before_state: { description: null, settings: {} },
      after_state: { description: 'Now with a description', settings: { quorum: 0.6 } },
    });
  });

  it('records community deleted', async () => {
    await request(app)
      .delete(`/api/v1/communities/${communityId}`)
      .set('Authorization', bearer(admin))
      .expect(200);

    const [deleted] = await entries('community.deleted');
    expect(deleted).toMatchObject({
      actor_address: admin,
      resource_id: communityId,
      community_id: communityId,
      after_state: { deleted: true },
    });
  });

  it('writes nothing for a rejected action', async () => {
    await request(app)
      .delete(`/api/v1/communities/${communityId}/members/${newcomer}`)
      .set('Authorization', bearer(admin))
      .expect(404);

    expect(await entries('member.removed')).toEqual([]);
  });
});
