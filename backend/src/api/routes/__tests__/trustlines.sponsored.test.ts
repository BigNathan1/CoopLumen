import { PoolClient } from 'pg';
import request from 'supertest';
import { Account, Keypair, Networks, Transaction, TransactionBuilder } from '@stellar/stellar-sdk';

jest.mock('../../../db', () => ({
  db: {
    connect: jest.fn().mockResolvedValue(undefined),
    query: jest.fn().mockResolvedValue([]),
    transaction: jest.fn(),
    ping: jest.fn().mockResolvedValue(true),
    end: jest.fn().mockResolvedValue(undefined),
  },
}));

jest.mock('../../middleware/auditLog', () => ({
  auditStateChange: (_req: unknown, _res: unknown, next: () => void) => next(),
}));

jest.mock('../../../utils/logger', () => ({
  logger: {
    warn: jest.fn(),
    error: jest.fn(),
    info: jest.fn(),
  },
}));

import app from '../../../app';
import { db } from '../../../db';
import { StellarService } from '../../../contracts/stellar';
import { createSessionToken } from '../../utils/sessionToken';

const mockDb = db as jest.Mocked<typeof db>;
const COMMUNITY_ID = '11111111-1111-4111-8111-111111111111';
const ISSUER_KEY = Keypair.random().publicKey();

function authHeader(address: string): string {
  return `Bearer ${createSessionToken(address).token}`;
}

function setupDb(opts: {
  communityExists?: boolean;
  isMember?: boolean;
  usedCount?: number;
  alreadyReserved?: boolean;
}) {
  const clientQuery = jest.fn(async (sql: string) => {
    if (sql.includes('FROM communities')) {
      return { rows: opts.communityExists === false ? [] : [{ id: COMMUNITY_ID }] };
    }
    if (sql.includes('FROM members')) {
      return { rows: opts.isMember === false ? [] : [{ role: 'member' }] };
    }
    if (sql.includes('actor_address = $2')) {
      return { rows: opts.alreadyReserved ? [{ id: 'audit-1' }] : [] };
    }
    if (sql.includes('COUNT(*)')) {
      return { rows: [{ count: opts.usedCount ?? 0 }] };
    }
    return { rows: [] };
  });

  mockDb.transaction.mockImplementation((fn: (client: PoolClient) => Promise<unknown>) =>
    fn({ query: clientQuery } as unknown as PoolClient)
  );
  return clientQuery;
}

describe('POST /api/v1/trustlines/build-sponsored', () => {
  const originalEnv = process.env;
  let sponsor: Keypair;
  let member: Keypair;

  beforeEach(() => {
    jest.clearAllMocks();
    sponsor = Keypair.random();
    member = Keypair.random();
    process.env = {
      ...originalEnv,
      STELLAR_NETWORK: 'testnet',
      RESERVE_SPONSOR_SECRET: sponsor.secret(),
      RESERVE_SPONSOR_MAX_PER_COMMUNITY: '2',
    };
    jest.spyOn(StellarService, 'getNetwork').mockReturnValue(Networks.TESTNET);
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('builds beginSponsoringFutureReserves / changeTrust / endSponsoringFutureReserves signed by the sponsor', async () => {
    const clientQuery = setupDb({ usedCount: 0 });
    jest.spyOn(StellarService, 'loadAccount').mockImplementation(async (pubKey) => {
      if (pubKey === sponsor.publicKey()) {
        return new Account(pubKey, '10') as Awaited<ReturnType<typeof StellarService.loadAccount>>;
      }
      return {
        accountId: () => pubKey,
        balances: [{ asset_type: 'native', balance: '0.0000000' }],
      } as unknown as Awaited<ReturnType<typeof StellarService.loadAccount>>;
    });

    const res = await request(app)
      .post('/api/v1/trustlines/build-sponsored')
      .set('Authorization', authHeader(member.publicKey()))
      .send({
        communityId: COMMUNITY_ID,
        accountPublicKey: member.publicKey(),
        assetCode: 'COOP',
        assetIssuer: ISSUER_KEY,
        limit: '500',
      });

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      sponsorPublicKey: sponsor.publicKey(),
      reserveXlm: '0.5000000',
      remainingSponsored: 1,
    });

    const tx = TransactionBuilder.fromXDR(res.body.data.xdr, Networks.TESTNET) as Transaction;
    expect(tx.source).toBe(sponsor.publicKey());
    expect(tx.signatures).toHaveLength(1);
    expect(tx.operations.map((op) => op.type)).toEqual([
      'beginSponsoringFutureReserves',
      'changeTrust',
      'endSponsoringFutureReserves',
    ]);
    expect(tx.operations[0]).toMatchObject({
      type: 'beginSponsoringFutureReserves',
      sponsoredId: member.publicKey(),
    });
    expect(tx.operations[1]).toMatchObject({
      type: 'changeTrust',
      source: member.publicKey(),
      limit: '500.0000000',
    });
    expect(tx.operations[2]).toMatchObject({
      type: 'endSponsoringFutureReserves',
      source: member.publicKey(),
    });
    expect(clientQuery).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO audit_log'),
      expect.arrayContaining([member.publicKey(), COMMUNITY_ID])
    );
  });

  it('rejects requests once the per-community sponsored reserve cap is reached', async () => {
    setupDb({ usedCount: 2 });

    const res = await request(app)
      .post('/api/v1/trustlines/build-sponsored')
      .set('Authorization', authHeader(member.publicKey()))
      .send({
        communityId: COMMUNITY_ID,
        accountPublicKey: member.publicKey(),
        assetCode: 'COOP',
        assetIssuer: ISSUER_KEY,
      });

    expect(res.status).toBe(429);
    expect(res.body.error).toMatch(/cap \(2\)/i);
  });

  it('lets a member rebuild an existing reservation at the cap without using another slot', async () => {
    const clientQuery = setupDb({ usedCount: 2, alreadyReserved: true });
    jest.spyOn(StellarService, 'loadAccount').mockImplementation(async (pubKey) => {
      if (pubKey === sponsor.publicKey()) {
        return new Account(pubKey, '10') as Awaited<ReturnType<typeof StellarService.loadAccount>>;
      }
      return {
        accountId: () => pubKey,
        balances: [{ asset_type: 'native', balance: '0.0000000' }],
      } as unknown as Awaited<ReturnType<typeof StellarService.loadAccount>>;
    });

    const res = await request(app)
      .post('/api/v1/trustlines/build-sponsored')
      .set('Authorization', authHeader(member.publicKey()))
      .send({
        communityId: COMMUNITY_ID,
        accountPublicKey: member.publicKey(),
        assetCode: 'COOP',
        assetIssuer: ISSUER_KEY,
      });

    expect(res.status).toBe(200);
    expect(res.body.data.remainingSponsored).toBe(0);
    expect(clientQuery).not.toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO audit_log'),
      expect.anything()
    );
  });

  it('rejects non-members and requests for another account', async () => {
    setupDb({ isMember: false });

    const nonMemberRes = await request(app)
      .post('/api/v1/trustlines/build-sponsored')
      .set('Authorization', authHeader(member.publicKey()))
      .send({
        communityId: COMMUNITY_ID,
        accountPublicKey: member.publicKey(),
        assetCode: 'COOP',
        assetIssuer: ISSUER_KEY,
      });
    expect(nonMemberRes.status).toBe(403);

    const otherRes = await request(app)
      .post('/api/v1/trustlines/build-sponsored')
      .set('Authorization', authHeader(Keypair.random().publicKey()))
      .send({
        communityId: COMMUNITY_ID,
        accountPublicKey: member.publicKey(),
        assetCode: 'COOP',
        assetIssuer: ISSUER_KEY,
      });
    expect(otherRes.status).toBe(403);
  });

  it('returns 409 when the account already holds the trustline', async () => {
    setupDb({ usedCount: 0 });
    jest.spyOn(StellarService, 'loadAccount').mockResolvedValue({
      balances: [{ asset_type: 'credit_alphanum4', asset_code: 'COOP', asset_issuer: ISSUER_KEY }],
    } as unknown as Awaited<ReturnType<typeof StellarService.loadAccount>>);

    const res = await request(app)
      .post('/api/v1/trustlines/build-sponsored')
      .set('Authorization', authHeader(member.publicKey()))
      .send({
        communityId: COMMUNITY_ID,
        accountPublicKey: member.publicKey(),
        assetCode: 'COOP',
        assetIssuer: ISSUER_KEY,
      });

    expect(res.status).toBe(409);
  });

  it('returns 503 without leaking secrets when sponsor key is invalid', async () => {
    process.env.RESERVE_SPONSOR_SECRET = 'bad-sponsor-key';

    const res = await request(app)
      .post('/api/v1/trustlines/build-sponsored')
      .set('Authorization', authHeader(member.publicKey()))
      .send({
        communityId: COMMUNITY_ID,
        accountPublicKey: member.publicKey(),
        assetCode: 'COOP',
        assetIssuer: ISSUER_KEY,
      });

    expect(res.status).toBe(503);
    expect(JSON.stringify(res.body)).not.toContain('bad-sponsor-key');
  });
});
