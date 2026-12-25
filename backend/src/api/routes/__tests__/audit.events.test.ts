/**
 * Every role, community, token, batch and loan-default action must leave an
 * audit_log entry carrying actor, action, target, community, request id and,
 * where it applies, before/after state. The database is mocked, so these tests
 * read the INSERT parameters the routes send.
 */
import request from 'supertest';
import { Keypair } from '@stellar/stellar-sdk';
import { PoolClient } from 'pg';
import app from '../../../app';
import { db } from '../../../db';
import { buildUnsignedPayment } from '../../../contracts/transactions';
import { buildBatchPayment, submitBatchPayment } from '../../../contracts/batchPayments';
import { detectLoanDefaults } from '../../../jobs/loanDefaults';
import { createSessionToken } from '../../utils/sessionToken';

jest.mock('../../../db', () => ({
  db: {
    connect: jest.fn().mockResolvedValue(undefined),
    query: jest.fn(),
    transaction: jest.fn(),
    ping: jest.fn(),
  },
}));

jest.mock('../../../contracts/transactions', () => ({
  buildUnsignedPayment: jest.fn(),
  submitSignedXdr: jest.fn(),
}));

jest.mock('../../../contracts/batchPayments', () => ({
  buildBatchPayment: jest.fn(),
  submitBatchPayment: jest.fn(),
}));

const mockDb = db as jest.Mocked<typeof db>;

const communityId = '11111111-1111-4111-8111-111111111111';
const loanId = '22222222-2222-4222-8222-222222222222';
const admin = Keypair.random().publicKey();
const target = Keypair.random().publicKey();
const issuer = Keypair.random().publicKey();

const bearer = (address: string): string => `Bearer ${createSessionToken(address).token}`;

interface AuditRow {
  actor: string | null;
  action: string;
  resourceType: string;
  resourceId: string | null;
  communityId: string | null;
  requestId: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  raw: string;
}

/** Structured entries (`<resource>.<verb>`) written through the audit helper. */
function auditRows(calls: unknown[][] = mockDb.query.mock.calls): AuditRow[] {
  return calls
    .filter(
      ([sql, params]) =>
        typeof sql === 'string' &&
        sql.includes('INSERT INTO audit_log') &&
        sql.includes('request_id') &&
        Array.isArray(params)
    )
    .map(([, params]) => {
      const p = params as (string | null)[];
      return {
        actor: p[0],
        action: p[2] as string,
        resourceType: p[3] as string,
        resourceId: p[4],
        communityId: p[5],
        requestId: p[6],
        before: p[7] ? JSON.parse(p[7]) : null,
        after: p[8] ? JSON.parse(p[8]) : null,
        raw: JSON.stringify(p),
      };
    });
}

function routeQueries(handlers: Array<[RegExp, unknown]>): void {
  mockDb.query.mockImplementation((async (sql: string) => {
    if (/^\s*SELECT role FROM members/.test(sql)) return [{ role: 'admin' }];
    for (const [pattern, rows] of handlers) {
      if (pattern.test(sql)) return typeof rows === 'function' ? rows() : rows;
    }
    return [];
  }) as never);
}

beforeEach(() => {
  jest.resetAllMocks();
});

describe('audit entries for community and role actions', () => {
  it('records member.added with actor, community and request id', async () => {
    routeQueries([
      [/FROM communities WHERE id/, [{ id: communityId }]],
      [/INSERT INTO members/, [{ stellar_address: target, role: 'treasurer', joined_at: 'now' }]],
    ]);

    const res = await request(app)
      .post(`/api/v1/communities/${communityId}/members`)
      .set('Authorization', bearer(admin))
      .set('x-request-id', 'req-member-added-1')
      .send({ stellarAddress: target, role: 'treasurer' });

    expect(res.status).toBe(201);
    expect(res.headers['x-request-id']).toBe('req-member-added-1');
    expect(auditRows()).toEqual([
      expect.objectContaining({
        actor: admin,
        action: 'member.added',
        resourceType: 'member',
        resourceId: target,
        communityId,
        requestId: 'req-member-added-1',
        after: { role: 'treasurer' },
      }),
    ]);
  });

  it('records member.role_changed with the previous and new role', async () => {
    routeQueries([
      [
        /UPDATE members AS m/,
        [{ stellar_address: target, role: 'treasurer', joined_at: 'now', previous_role: 'member' }],
      ],
    ]);

    const res = await request(app)
      .put(`/api/v1/communities/${communityId}/members/${target}`)
      .set('Authorization', bearer(admin))
      .send({ role: 'treasurer' });

    expect(res.status).toBe(200);
    // The helper column used for the audit entry is not part of the response.
    expect(res.body.data).toEqual({
      stellar_address: target,
      role: 'treasurer',
      joined_at: 'now',
    });
    const [row] = auditRows();
    expect(row).toMatchObject({
      actor: admin,
      action: 'member.role_changed',
      resourceId: target,
      communityId,
      before: { role: 'member' },
      after: { role: 'treasurer' },
    });
    expect(row.requestId).toEqual(expect.any(String));
  });

  it('records member.removed with the role the member held', async () => {
    routeQueries([
      [/UPDATE members SET deleted_at/, [{ stellar_address: target, role: 'observer' }]],
    ]);

    const res = await request(app)
      .delete(`/api/v1/communities/${communityId}/members/${target}`)
      .set('Authorization', bearer(admin));

    expect(res.status).toBe(200);
    expect(auditRows()).toEqual([
      expect.objectContaining({
        actor: admin,
        action: 'member.removed',
        resourceId: target,
        communityId,
        before: { role: 'observer' },
        after: { removed: true },
      }),
    ]);
  });

  it('records community.updated with before and after of only the changed fields', async () => {
    routeQueries([
      [
        /FROM communities c/,
        [{ id: communityId, name: 'Old', description: 'same', settings: { ltvLimit: 0.4 } }],
      ],
      [/FROM communities WHERE LOWER/, []],
    ]);
    mockDb.transaction.mockImplementation((async (fn: (c: PoolClient) => Promise<unknown>) =>
      fn({
        query: jest.fn(async () => ({
          rows: [{ id: communityId, name: 'New', description: 'same' }],
        })),
      } as unknown as PoolClient)) as never);

    const res = await request(app)
      .put(`/api/v1/communities/${communityId}`)
      .set('Authorization', bearer(admin))
      .send({ name: 'New', settings: { ltvLimit: 0.6 } });

    expect(res.status).toBe(200);
    const [row] = auditRows();
    expect(row).toMatchObject({
      actor: admin,
      action: 'community.updated',
      resourceType: 'community',
      resourceId: communityId,
      communityId,
      before: { name: 'Old', settings: { ltvLimit: 0.4 } },
      after: { name: 'New', settings: { ltvLimit: 0.6 } },
    });
    expect(row.before).not.toHaveProperty('description');
  });

  it('records community.deleted', async () => {
    routeQueries([[/UPDATE communities SET deleted_at/, [{ id: communityId }]]]);

    const res = await request(app)
      .delete(`/api/v1/communities/${communityId}`)
      .set('Authorization', bearer(admin));

    expect(res.status).toBe(200);
    expect(auditRows()).toEqual([
      expect.objectContaining({
        actor: admin,
        action: 'community.deleted',
        resourceId: communityId,
        communityId,
        after: { deleted: true },
      }),
    ]);
  });

  it('does not record an entry when the action fails', async () => {
    routeQueries([[/UPDATE members SET deleted_at/, []]]);

    const res = await request(app)
      .delete(`/api/v1/communities/${communityId}/members/${target}`)
      .set('Authorization', bearer(admin));

    expect(res.status).toBe(404);
    expect(auditRows()).toEqual([]);
  });

  it('still answers when the audit write fails', async () => {
    routeQueries([[/UPDATE communities SET deleted_at/, [{ id: communityId }]]]);
    const original = mockDb.query.getMockImplementation()!;
    mockDb.query.mockImplementation((async (sql: string, params: unknown[]) => {
      if (sql.includes('INSERT INTO audit_log')) throw new Error('audit table unavailable');
      return original(sql, params);
    }) as never);

    const res = await request(app)
      .delete(`/api/v1/communities/${communityId}`)
      .set('Authorization', bearer(admin));

    expect(res.status).toBe(200);
  });
});

describe('audit entries for token and treasury actions', () => {
  it('records token.burn_built for the community owning the asset', async () => {
    (buildUnsignedPayment as jest.Mock).mockResolvedValueOnce('UNSIGNED-BURN-XDR');
    routeQueries([[/FROM communities\s+WHERE asset_code/, [{ id: communityId }]]]);
    const holder = Keypair.random().publicKey();

    const res = await request(app)
      .post('/api/v1/tokens/build-burn')
      .send({ holderPublicKey: holder, assetCode: 'ECO', assetIssuer: issuer, amount: '25' });

    expect(res.status).toBe(200);
    const [row] = auditRows();
    expect(row).toMatchObject({
      actor: holder,
      action: 'token.burn_built',
      resourceType: 'token',
      resourceId: `ECO:${issuer}`,
      communityId,
      after: { assetCode: 'ECO', amount: '25', holderPublicKey: holder },
    });
    // Never the transaction envelope.
    expect(row.raw).not.toContain('UNSIGNED-BURN-XDR');
  });

  it('records token.airdrop_built with the recipient count', async () => {
    (buildBatchPayment as jest.Mock).mockResolvedValueOnce('UNSIGNED-AIRDROP-XDR');
    routeQueries([
      [
        /SELECT asset_code, asset_issuer FROM communities/,
        [{ asset_code: 'ECO', asset_issuer: issuer }],
      ],
      [
        /SELECT stellar_address FROM members/,
        [{ stellar_address: target }, { stellar_address: admin }],
      ],
    ]);

    const res = await request(app)
      .post('/api/v1/tokens/build-airdrop')
      .send({ communityId, issuerPublicKey: issuer, amount: '5' });

    expect(res.status).toBe(200);
    const [row] = auditRows();
    expect(row).toMatchObject({
      actor: issuer,
      action: 'token.airdrop_built',
      communityId,
      after: { assetCode: 'ECO', amount: '5', recipientCount: 2 },
    });
    expect(row.raw).not.toContain('UNSIGNED-AIRDROP-XDR');
  });

  it('records batch.disbursed without the sender secret', async () => {
    const sender = Keypair.random();
    (submitBatchPayment as jest.Mock).mockResolvedValueOnce('hash-abc-123');
    routeQueries([]);

    const res = await request(app)
      .post('/api/v1/batch/disburse')
      .set('Authorization', bearer(sender.publicKey()))
      .send({
        senderSecret: sender.secret(),
        payments: [
          { destinationPublicKey: target, amount: '10', assetCode: 'XLM' },
          { destinationPublicKey: admin, amount: '2.5', assetCode: 'XLM' },
        ],
      });

    expect(res.status).toBe(200);
    const [row] = auditRows();
    expect(row).toMatchObject({
      actor: sender.publicKey(),
      action: 'batch.disbursed',
      resourceType: 'batch',
      resourceId: 'hash-abc-123',
      after: { txHash: 'hash-abc-123', paymentsCount: 2, totalAmount: '12.5', assetCodes: ['XLM'] },
    });
    expect(row.raw).not.toContain(sender.secret());
  });
});

describe('audit entries for loan defaults', () => {
  const lender = Keypair.random().publicKey();
  const borrower = Keypair.random().publicKey();

  it('records loan.defaulted in the same transaction as the status change', async () => {
    routeQueries([
      [/SELECT \* FROM loans WHERE id/, [{ id: loanId, status: 'active', lender_address: lender }]],
    ]);
    const clientQuery = jest.fn(async (sql: string) => {
      if (sql.includes('FOR UPDATE')) {
        return {
          rows: [
            {
              id: loanId,
              status: 'active',
              community_id: communityId,
              borrower_address: borrower,
              lender_address: lender,
            },
          ],
        };
      }
      if (sql.includes("SET status = 'defaulted'")) {
        return { rows: [{ id: loanId, status: 'defaulted', amount: '10', amount_repaid: '0' }] };
      }
      return { rows: [{ on_time_repayments: 0, defaults: 1 }] };
    });
    mockDb.transaction.mockImplementation((async (fn: (c: PoolClient) => Promise<unknown>) =>
      fn({ query: clientQuery } as unknown as PoolClient)) as never);

    const res = await request(app)
      .post(`/api/v1/loans/${loanId}/default`)
      .set('Authorization', bearer(lender))
      .send({});

    expect(res.status).toBe(200);
    const [row] = auditRows(clientQuery.mock.calls);
    expect(row).toMatchObject({
      actor: lender,
      action: 'loan.defaulted',
      resourceType: 'loan',
      resourceId: loanId,
      communityId,
      before: { status: 'active' },
      after: { status: 'defaulted', borrower },
    });
    // Written through the transaction client, not the pool.
    expect(auditRows()).toEqual([]);
  });

  it('records loan.defaulted for the scheduled sweep with no actor', async () => {
    const overdue = {
      id: loanId,
      community_id: communityId,
      borrower_address: borrower,
      lender_address: lender,
      amount: '10',
      due_at: '2026-01-01T00:00:00Z',
    };
    mockDb.query.mockResolvedValueOnce([overdue] as never);
    const clientQuery = jest.fn(async (sql: string) =>
      sql.includes('FOR UPDATE')
        ? { rows: [overdue] }
        : { rows: [{ on_time_repayments: 0, defaults: 1 }] }
    );
    mockDb.transaction.mockImplementation((async (fn: (c: PoolClient) => Promise<unknown>) =>
      fn({ query: clientQuery } as unknown as PoolClient)) as never);

    await detectLoanDefaults();

    const [row] = auditRows(clientQuery.mock.calls);
    expect(row).toMatchObject({
      actor: null,
      action: 'loan.defaulted',
      resourceId: loanId,
      communityId,
      requestId: null,
      after: { status: 'defaulted', autoDetected: true },
    });
  });
});
