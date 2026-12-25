import request from 'supertest';
import { Account, Keypair } from '@stellar/stellar-sdk';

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

import app from '../../../app';
import { db } from '../../../db';
import { StellarService } from '../../../contracts/stellar';
import { createSessionToken } from '../../utils/sessionToken';

const mockDb = db as jest.Mocked<typeof db>;
const COMMUNITY_ID = '11111111-1111-4111-8111-111111111111';
const TREASURY = Keypair.random().publicKey();
const ADMIN = Keypair.random().publicKey();
const NEW_SIGNER = Keypair.random().publicKey();

function authHeader(address: string): string {
  return `Bearer ${createSessionToken(address).token}`;
}

function mockDbFor(opts: { isSigner: boolean; issuer: string | null }) {
  mockDb.query.mockImplementation(async (sql: string) => {
    if (sql.includes('FROM members')) return opts.isSigner ? [{ '?column?': 1 }] : [];
    if (sql.includes('FROM communities')) {
      return opts.issuer === null ? [] : [{ issuer_public_key: opts.issuer }];
    }
    return [];
  });
}

function mockTreasuryAccount() {
  const account = Object.assign(new Account(TREASURY, '100'), {
    thresholds: { low_threshold: 0, med_threshold: 0, high_threshold: 0 },
    signers: [{ key: TREASURY, weight: 1, type: 'ed25519_public_key' }],
  });
  jest
    .spyOn(StellarService, 'getServer')
    .mockReturnValue({ loadAccount: jest.fn().mockResolvedValue(account) } as never);
}

const path = `/api/v1/multisig/community/${COMMUNITY_ID}/signers/build`;
const body = {
  accountPublicKey: TREASURY,
  addSigners: [{ publicKey: NEW_SIGNER, weight: 1 }],
};

describe('POST /api/v1/multisig/community/:communityId/signers/build', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    mockDb.query.mockReset();
  });

  it('rejects callers who are not admins or treasurers', async () => {
    mockDbFor({ isSigner: false, issuer: TREASURY });
    const res = await request(app).post(path).set('Authorization', authHeader(ADMIN)).send(body);
    expect(res.status).toBe(403);
  });

  it("rejects an account that is not the community's treasury", async () => {
    mockDbFor({ isSigner: true, issuer: Keypair.random().publicKey() });
    const loadSpy = jest.spyOn(StellarService, 'getServer');
    const res = await request(app).post(path).set('Authorization', authHeader(ADMIN)).send(body);
    expect(res.status).toBe(422);
    expect(loadSpy).not.toHaveBeenCalled();
  });

  it('returns 404 when the community does not exist', async () => {
    mockDbFor({ isSigner: true, issuer: null });
    const res = await request(app).post(path).set('Authorization', authHeader(ADMIN)).send(body);
    expect(res.status).toBe(404);
  });

  it('builds an unsigned signer update for the community treasury', async () => {
    mockDbFor({ isSigner: true, issuer: TREASURY });
    mockTreasuryAccount();
    const res = await request(app).post(path).set('Authorization', authHeader(ADMIN)).send(body);
    expect(res.status).toBe(200);
    expect(typeof res.body.data.xdr).toBe('string');
    expect(res.body.data.requiresMultisig).toBe(false);
  });
});
