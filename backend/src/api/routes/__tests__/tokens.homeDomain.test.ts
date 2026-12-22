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

function auth(address = issuer.publicKey()): string {
  return `Bearer ${createSessionToken(address).token}`;
}

describe('POST /api/v1/tokens/build-home-domain', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    mockGetNetwork.mockReturnValue(Networks.TESTNET);
    mockLoadAccount.mockImplementation((pk: string) => Promise.resolve(new Account(pk, '1')));
    delete process.env.STELLAR_HOME_DOMAIN;
  });

  it('rejects unauthenticated requests with 401', async () => {
    const res = await request(app).post('/api/v1/tokens/build-home-domain').send({
      issuerPublicKey: issuer.publicKey(),
      homeDomain: 'cooplumen.org',
    });

    expect(res.status).toBe(401);
  });

  it('rejects non-admin/non-treasurer callers with 403', async () => {
    mockDb.query
      .mockResolvedValueOnce([{ id: 'community-1' }])
      .mockResolvedValueOnce([{ role: 'member' }]);

    const res = await request(app)
      .post('/api/v1/tokens/build-home-domain')
      .set('Authorization', auth())
      .send({
        issuerPublicKey: issuer.publicKey(),
        homeDomain: 'cooplumen.org',
      });

    expect(res.status).toBe(403);
  });

  it('returns an unsigned setOptions XDR setting home_domain', async () => {
    mockDb.query
      .mockResolvedValueOnce([{ id: 'community-1' }])
      .mockResolvedValueOnce([{ role: 'admin' }]);

    const res = await request(app)
      .post('/api/v1/tokens/build-home-domain')
      .set('Authorization', auth())
      .send({
        issuerPublicKey: issuer.publicKey(),
        homeDomain: 'cooplumen.org',
      });

    expect(res.status).toBe(200);
    expect(res.body.data.homeDomain).toBe('cooplumen.org');
    const tx = TransactionBuilder.fromXDR(res.body.data.xdr, Networks.TESTNET) as Transaction;
    expect(tx.operations).toHaveLength(1);
    expect(tx.operations[0].type).toBe('setOptions');
    expect((tx.operations[0] as Operation.SetOptions).homeDomain).toBe('cooplumen.org');
  });

  it('uses STELLAR_HOME_DOMAIN when homeDomain is omitted', async () => {
    process.env.STELLAR_HOME_DOMAIN = 'env.cooplumen.org';
    mockDb.query
      .mockResolvedValueOnce([{ id: 'community-1' }])
      .mockResolvedValueOnce([{ role: 'treasurer' }]);

    const res = await request(app)
      .post('/api/v1/tokens/build-home-domain')
      .set('Authorization', auth())
      .send({ issuerPublicKey: issuer.publicKey() });

    expect(res.status).toBe(200);
    expect(res.body.data.homeDomain).toBe('env.cooplumen.org');
  });

  it('rejects a homeDomain containing a URL scheme with 400', async () => {
    const res = await request(app)
      .post('/api/v1/tokens/build-home-domain')
      .set('Authorization', auth())
      .send({
        issuerPublicKey: issuer.publicKey(),
        homeDomain: 'https://cooplumen.org',
      });

    expect(res.status).toBe(400);
  });
});
