import { PoolClient } from 'pg';
import request from 'supertest';
import {
  Account,
  Asset,
  FeeBumpTransaction,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
} from '@stellar/stellar-sdk';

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
const OTHER_COMMUNITY_ID = '22222222-2222-4222-8222-222222222222';
const AUDIT_ID = '33333333-3333-4333-8333-333333333333';

function authHeader(address: string): string {
  return `Bearer ${createSessionToken(address).token}`;
}

function buildInnerTx(params: {
  signer: Keypair;
  source?: string;
  fee?: string;
  operation?: ReturnType<typeof Operation.changeTrust>;
  sign?: boolean;
}): string {
  const issuer = Keypair.random().publicKey();
  const asset = new Asset('COOP', issuer);
  const account = new Account(params.source ?? params.signer.publicKey(), '100');
  const tx = new TransactionBuilder(account, {
    fee: params.fee ?? '100',
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(params.operation ?? Operation.changeTrust({ asset }))
    .setTimeout(300)
    .build();

  if (params.sign !== false) {
    tx.sign(params.signer);
  }
  return tx.toXDR();
}

function setupDbTransaction(opts: {
  communityExists?: boolean;
  isMember?: boolean;
  usedTxCount?: number;
  usedFeeStroops?: string;
}): jest.Mock {
  const clientQuery = jest.fn(async (sql: string) => {
    if (sql.includes('FROM communities')) {
      return { rows: opts.communityExists === false ? [] : [{ id: COMMUNITY_ID }] };
    }
    if (sql.includes('FROM members')) {
      return { rows: opts.isMember === false ? [] : [{ role: 'member' }] };
    }
    if (sql.includes('pg_advisory_xact_lock')) {
      return { rows: [] };
    }
    if (sql.includes('FROM audit_log')) {
      return {
        rows: [
          {
            tx_count: opts.usedTxCount ?? 0,
            fee_stroops: opts.usedFeeStroops ?? '0',
          },
        ],
      };
    }
    if (sql.includes('INSERT INTO audit_log')) {
      return { rows: [{ id: AUDIT_ID }] };
    }
    return { rows: [] };
  });

  mockDb.transaction.mockImplementation((fn: (client: PoolClient) => Promise<unknown>) =>
    fn({ query: clientQuery } as unknown as PoolClient)
  );
  return clientQuery;
}

describe('POST /api/v1/fees/sponsor', () => {
  const originalEnv = process.env;
  let sponsorKeypair: Keypair;
  let memberKeypair: Keypair;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env = { ...originalEnv, STELLAR_NETWORK: 'testnet' };
    sponsorKeypair = Keypair.random();
    memberKeypair = Keypair.random();
    process.env.FEE_SPONSOR_SECRET = sponsorKeypair.secret();
    jest.spyOn(StellarService, 'getNetwork').mockReturnValue(Networks.TESTNET);
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('sponsors an allowed member-signed transaction, wraps it in a fee bump, and logs to audit_log', async () => {
    const clientQuery = setupDbTransaction({});
    const submitSpy = jest
      .spyOn(StellarService, 'submitTransaction')
      .mockImplementation(async (tx) => {
        expect(tx).toBeInstanceOf(FeeBumpTransaction);
        const feeBump = tx as FeeBumpTransaction;
        expect(feeBump.feeSource).toBe(sponsorKeypair.publicKey());
        expect(feeBump.innerTransaction.source).toBe(memberKeypair.publicKey());
        return { hash: 'abc123sponsoredhash' } as Awaited<
          ReturnType<typeof StellarService.submitTransaction>
        >;
      });

    const signedXdr = buildInnerTx({ signer: memberKeypair });
    const res = await request(app)
      .post('/api/v1/fees/sponsor')
      .set('Authorization', authHeader(memberKeypair.publicKey()))
      .send({ communityId: COMMUNITY_ID, signedXdr });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      data: {
        txHash: 'abc123sponsoredhash',
        sponsorPublicKey: sponsorKeypair.publicKey(),
        feeStroops: '200',
        operationTypes: ['changeTrust'],
        auditLogId: AUDIT_ID,
      },
    });
    expect(submitSpy).toHaveBeenCalledTimes(1);
    expect(clientQuery).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO audit_log'),
      expect.arrayContaining([memberKeypair.publicKey(), COMMUNITY_ID])
    );
    expect(mockDb.query).toHaveBeenCalledWith(expect.stringContaining('UPDATE audit_log'), [
      AUDIT_ID,
      'abc123sponsoredhash',
    ]);
  });

  it('supports per-community sponsor keys via FEE_SPONSOR_COMMUNITY_SECRETS', async () => {
    const communitySponsor = Keypair.random();
    process.env.FEE_SPONSOR_COMMUNITY_SECRETS = JSON.stringify({
      [OTHER_COMMUNITY_ID]: communitySponsor.secret(),
    });
    setupDbTransaction({});
    jest.spyOn(StellarService, 'submitTransaction').mockResolvedValue({
      hash: 'communityhash',
    } as Awaited<ReturnType<typeof StellarService.submitTransaction>>);

    const res = await request(app)
      .post('/api/v1/fees/sponsor')
      .set('Authorization', authHeader(memberKeypair.publicKey()))
      .send({
        communityId: OTHER_COMMUNITY_ID,
        signedXdr: buildInnerTx({ signer: memberKeypair }),
      });

    expect(res.status).toBe(200);
    expect(res.body.data.sponsorPublicKey).toBe(communitySponsor.publicKey());
  });

  it('rejects disallowed operations (e.g. setOptions) without submitting to Horizon', async () => {
    const submitSpy = jest.spyOn(StellarService, 'submitTransaction');
    const signedXdr = buildInnerTx({
      signer: memberKeypair,
      operation: Operation.setOptions({ homeDomain: 'evil.example' }),
    });

    const res = await request(app)
      .post('/api/v1/fees/sponsor')
      .set('Authorization', authHeader(memberKeypair.publicKey()))
      .send({ communityId: COMMUNITY_ID, signedXdr });

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('DISALLOWED_OPERATION');
    expect(submitSpy).not.toHaveBeenCalled();
    expect(mockDb.transaction).not.toHaveBeenCalled();
  });

  it('rejects inner transactions that exceed the maximum fee policy', async () => {
    process.env.FEE_SPONSOR_MAX_FEE_STROOPS = '500';
    const submitSpy = jest.spyOn(StellarService, 'submitTransaction');
    const signedXdr = buildInnerTx({ signer: memberKeypair, fee: '600' });

    const res = await request(app)
      .post('/api/v1/fees/sponsor')
      .set('Authorization', authHeader(memberKeypair.publicKey()))
      .send({ communityId: COMMUNITY_ID, signedXdr });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('FEE_EXCEEDS_MAX');
    expect(submitSpy).not.toHaveBeenCalled();
  });

  it('rejects callers who are not active members of the community', async () => {
    setupDbTransaction({ isMember: false });
    const submitSpy = jest.spyOn(StellarService, 'submitTransaction');

    const res = await request(app)
      .post('/api/v1/fees/sponsor')
      .set('Authorization', authHeader(memberKeypair.publicKey()))
      .send({ communityId: COMMUNITY_ID, signedXdr: buildInnerTx({ signer: memberKeypair }) });

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('NOT_COMMUNITY_MEMBER');
    expect(submitSpy).not.toHaveBeenCalled();
  });

  it('rejects requests when the member has reached the daily sponsorship cap', async () => {
    process.env.FEE_SPONSOR_DAILY_TX_CAP = '3';
    const clientQuery = setupDbTransaction({ usedTxCount: 3 });
    const submitSpy = jest.spyOn(StellarService, 'submitTransaction');

    const res = await request(app)
      .post('/api/v1/fees/sponsor')
      .set('Authorization', authHeader(memberKeypair.publicKey()))
      .send({ communityId: COMMUNITY_ID, signedXdr: buildInnerTx({ signer: memberKeypair }) });

    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('DAILY_CAP_EXCEEDED');
    expect(submitSpy).not.toHaveBeenCalled();

    // Failed attempts still cost the sponsor a fee on-chain, so the usage
    // query must count every reservation, not only successful ones.
    const usageSql = clientQuery.mock.calls
      .map(([sql]) => sql as string)
      .find((sql) => sql.includes('FROM audit_log'));
    expect(usageSql).toBeDefined();
    expect(usageSql).not.toMatch(/'status'/);
  });

  it('rejects when the daily sponsored stroops cap would be exceeded', async () => {
    process.env.FEE_SPONSOR_DAILY_STROOPS_CAP = '300';
    setupDbTransaction({ usedTxCount: 1, usedFeeStroops: '200' });
    const submitSpy = jest.spyOn(StellarService, 'submitTransaction');

    const res = await request(app)
      .post('/api/v1/fees/sponsor')
      .set('Authorization', authHeader(memberKeypair.publicKey()))
      .send({ communityId: COMMUNITY_ID, signedXdr: buildInnerTx({ signer: memberKeypair }) });

    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('DAILY_CAP_EXCEEDED');
    expect(submitSpy).not.toHaveBeenCalled();
  });

  it('rejects unsigned inner XDRs and source-mismatched inner XDRs', async () => {
    const unsignedRes = await request(app)
      .post('/api/v1/fees/sponsor')
      .set('Authorization', authHeader(memberKeypair.publicKey()))
      .send({
        communityId: COMMUNITY_ID,
        signedXdr: buildInnerTx({ signer: memberKeypair, sign: false }),
      });

    expect(unsignedRes.status).toBe(400);
    expect(unsignedRes.body.error.code).toBe('MISSING_MEMBER_SIGNATURE');

    const stranger = Keypair.random();
    const mismatchRes = await request(app)
      .post('/api/v1/fees/sponsor')
      .set('Authorization', authHeader(memberKeypair.publicKey()))
      .send({
        communityId: COMMUNITY_ID,
        signedXdr: buildInnerTx({ signer: stranger }),
      });

    expect(mismatchRes.status).toBe(403);
    expect(mismatchRes.body.error.code).toBe('SOURCE_MISMATCH');
  });

  it('returns 503 without leaking secret material when sponsor config is missing or malformed', async () => {
    process.env.FEE_SPONSOR_SECRET = 'not-a-valid-secret-value';

    const res = await request(app)
      .post('/api/v1/fees/sponsor')
      .set('Authorization', authHeader(memberKeypair.publicKey()))
      .send({ communityId: COMMUNITY_ID, signedXdr: buildInnerTx({ signer: memberKeypair }) });

    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('SPONSOR_NOT_CONFIGURED');
    expect(JSON.stringify(res.body)).not.toContain('not-a-valid-secret-value');
  });

  it('marks the audit_log reservation as failed and returns 502 when Horizon fails', async () => {
    setupDbTransaction({});
    jest.spyOn(StellarService, 'submitTransaction').mockRejectedValueOnce({
      response: { status: 503, data: { detail: 'Horizon unavailable' } },
    });

    const res = await request(app)
      .post('/api/v1/fees/sponsor')
      .set('Authorization', authHeader(memberKeypair.publicKey()))
      .send({ communityId: COMMUNITY_ID, signedXdr: buildInnerTx({ signer: memberKeypair }) });

    expect(res.status).toBe(502);
    expect(mockDb.query).toHaveBeenCalledWith(expect.stringContaining("'status', 'failed'"), [
      AUDIT_ID,
    ]);
  });
});
