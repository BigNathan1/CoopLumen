import request from 'supertest';
import {
  Account,
  Keypair,
  Networks,
  Operation,
  Transaction,
  TransactionBuilder,
} from '@stellar/stellar-sdk';
import app from '../../../app';
import { StellarService } from '../../../contracts/stellar';
import { db } from '../../../db';
import { createSessionToken } from '../../utils/sessionToken';

jest.mock('../../../db', () => ({
  db: { query: jest.fn() },
}));

jest.mock('../../../contracts/stellar', () => ({
  StellarService: {
    getServer: jest.fn(),
    getNetwork: jest.fn().mockReturnValue('Test SDF Network ; September 2015'),
    loadAccount: jest.fn(),
    submitTransaction: jest.fn(),
  },
}));

const mockDb = db as jest.Mocked<typeof db>;
const mockLoadAccount = StellarService.loadAccount as jest.Mock;
const mockGetNetwork = StellarService.getNetwork as jest.Mock;
const issuer = Keypair.random();
const member = Keypair.random();

function auth(address = issuer.publicKey()): string {
  return `Bearer ${createSessionToken(address).token}`;
}

describe('POST /api/v1/trustlines/build-flags', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    mockGetNetwork.mockReturnValue(Networks.TESTNET);
    mockLoadAccount.mockImplementation((pk: string) => Promise.resolve(new Account(pk, '1')));
  });

  it('rejects unauthenticated requests with 401', async () => {
    const res = await request(app).post('/api/v1/trustlines/build-flags').send({
      issuerPublicKey: issuer.publicKey(),
      trustorPublicKey: member.publicKey(),
      assetCode: 'COOP',
      authorized: true,
    });
    expect(res.status).toBe(401);
  });

  it('rejects non-admin/non-treasurer callers with 403', async () => {
    mockDb.query
      .mockResolvedValueOnce([{ id: 'community-1' }])
      .mockResolvedValueOnce([{ role: 'member' }]);

    const res = await request(app)
      .post('/api/v1/trustlines/build-flags')
      .set('Authorization', auth())
      .send({
        issuerPublicKey: issuer.publicKey(),
        trustorPublicKey: member.publicKey(),
        assetCode: 'COOP',
        authorized: true,
      });

    expect(res.status).toBe(403);
  });

  it('returns an unsigned setTrustLineFlags XDR for an admin', async () => {
    mockDb.query
      .mockResolvedValueOnce([{ id: 'community-1' }])
      .mockResolvedValueOnce([{ role: 'admin' }]);

    const res = await request(app)
      .post('/api/v1/trustlines/build-flags')
      .set('Authorization', auth())
      .send({
        issuerPublicKey: issuer.publicKey(),
        trustorPublicKey: member.publicKey(),
        assetCode: 'COOP',
        authorized: true,
      });

    expect(res.status).toBe(200);
    const tx = TransactionBuilder.fromXDR(res.body.data.xdr, Networks.TESTNET) as Transaction;
    expect(tx.operations).toHaveLength(1);
    expect(tx.operations[0].type).toBe('setTrustLineFlags');
    expect((tx.operations[0] as Operation.SetTrustLineFlags).flags.authorized).toBe(true);
  });

  it('returns 400 when issuerPublicKey is invalid', async () => {
    const res = await request(app)
      .post('/api/v1/trustlines/build-flags')
      .set('Authorization', auth())
      .send({
        issuerPublicKey: 'bad-key',
        trustorPublicKey: member.publicKey(),
        assetCode: 'COOP',
        authorized: true,
      });

    expect(res.status).toBe(400);
  });
});
