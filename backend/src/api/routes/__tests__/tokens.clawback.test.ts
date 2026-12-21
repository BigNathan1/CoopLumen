import request from 'supertest';
import { Keypair } from '@stellar/stellar-sdk';
import app from '../../../app';
import { buildUnsignedClawbackRecovery, buildUnsignedIssueAsset } from '../../../contracts/assets';
import { StellarError } from '../../../contracts/errors';
import { db } from '../../../db';
import { createSessionToken } from '../../utils/sessionToken';

jest.mock('../../../db', () => ({
  db: {
    query: jest.fn(),
  },
}));

jest.mock('../../../contracts/assets', () => ({
  buildUnsignedIssueAsset: jest.fn(),
  buildUnsignedClawbackRecovery: jest.fn(),
}));

const mockDb = db as jest.Mocked<typeof db>;
const mockBuildUnsignedIssueAsset = buildUnsignedIssueAsset as jest.Mock;
const mockBuildUnsignedClawbackRecovery = buildUnsignedClawbackRecovery as jest.Mock;

const communityId = '11111111-1111-4111-8111-111111111111';
const proposalId = '22222222-2222-4222-8222-222222222222';
const multisigRequestId = '33333333-3333-4333-8333-333333333333';

const issuerKeypair = Keypair.random();
const distributorKeypair = Keypair.random();
const adminKeypair = Keypair.random();
const oldWalletKeypair = Keypair.random();
const newWalletKeypair = Keypair.random();

function authHeader(address = adminKeypair.publicKey()): string {
  return `Bearer ${createSessionToken(address).token}`;
}

describe('clawback token routes', () => {
  beforeEach(() => {
    jest.resetAllMocks();
  });

  it('forwards clawbackEnabled when issuing with opt-in clawback', async () => {
    mockDb.query.mockResolvedValueOnce([{ role: 'admin' }]);
    mockBuildUnsignedIssueAsset.mockResolvedValueOnce('unsigned-clawback-issue-xdr');

    const res = await request(app)
      .post('/api/v1/tokens/build-issue')
      .set('Authorization', authHeader())
      .send({
        communityId,
        issuerPublicKey: issuerKeypair.publicKey(),
        assetCode: 'ECO',
        distributorPublicKey: distributorKeypair.publicKey(),
        amount: '1000',
        clawbackEnabled: true,
      });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ data: { xdr: 'unsigned-clawback-issue-xdr' } });
    expect(mockBuildUnsignedIssueAsset).toHaveBeenCalledWith({
      issuerPublicKey: issuerKeypair.publicKey(),
      assetCode: 'ECO',
      distributorPublicKey: distributorKeypair.publicKey(),
      amount: '1000',
      memo: undefined,
      clawbackEnabled: true,
    });
  });

  describe('POST /api/v1/tokens/clawback/build-recovery', () => {
    const baseBody = {
      communityId,
      issuerPublicKey: issuerKeypair.publicKey(),
      assetCode: 'ECO',
      fromPublicKey: oldWalletKeypair.publicKey(),
      toPublicKey: newWalletKeypair.publicKey(),
      amount: '50',
    };

    it('rejects unauthenticated requests with 401', async () => {
      const res = await request(app)
        .post('/api/v1/tokens/clawback/build-recovery')
        .send({ ...baseBody, proposalId });

      expect(res.status).toBe(401);
      expect(mockBuildUnsignedClawbackRecovery).not.toHaveBeenCalled();
    });

    it('rejects members without admin or treasurer role with 403', async () => {
      mockDb.query.mockResolvedValueOnce([{ role: 'member' }]);

      const res = await request(app)
        .post('/api/v1/tokens/clawback/build-recovery')
        .set('Authorization', authHeader())
        .send({ ...baseBody, proposalId });

      expect(res.status).toBe(403);
      expect(mockBuildUnsignedClawbackRecovery).not.toHaveBeenCalled();
    });

    it('rejects when neither proposalId nor multisigRequestId is supplied', async () => {
      const res = await request(app)
        .post('/api/v1/tokens/clawback/build-recovery')
        .set('Authorization', authHeader())
        .send(baseBody);

      expect(res.status).toBe(400);
      expect(mockBuildUnsignedClawbackRecovery).not.toHaveBeenCalled();
    });

    it('rejects when fromPublicKey and toPublicKey are identical', async () => {
      const res = await request(app)
        .post('/api/v1/tokens/clawback/build-recovery')
        .set('Authorization', authHeader())
        .send({ ...baseBody, toPublicKey: baseBody.fromPublicKey, proposalId });

      expect(res.status).toBe(400);
      expect(mockBuildUnsignedClawbackRecovery).not.toHaveBeenCalled();
    });

    it('rejects when governance proposal has not passed', async () => {
      mockDb.query
        .mockResolvedValueOnce([{ role: 'admin' }])
        .mockResolvedValueOnce([{ asset_code: 'ECO', asset_issuer: issuerKeypair.publicKey() }])
        .mockResolvedValueOnce([{ id: proposalId, status: 'active' }]);

      const res = await request(app)
        .post('/api/v1/tokens/clawback/build-recovery')
        .set('Authorization', authHeader())
        .send({ ...baseBody, proposalId });

      expect(res.status).toBe(403);
      expect(res.body.error).toContain('Governance proposal must be passed');
      expect(mockBuildUnsignedClawbackRecovery).not.toHaveBeenCalled();
      expect(mockDb.query).toHaveBeenCalledTimes(3);
    });

    it('rejects when multisig request has not been approved', async () => {
      mockDb.query
        .mockResolvedValueOnce([{ role: 'treasurer' }])
        .mockResolvedValueOnce([{ asset_code: 'ECO', asset_issuer: issuerKeypair.publicKey() }])
        .mockResolvedValueOnce([{ id: multisigRequestId, status: 'pending' }]);

      const res = await request(app)
        .post('/api/v1/tokens/clawback/build-recovery')
        .set('Authorization', authHeader())
        .send({ ...baseBody, multisigRequestId });

      expect(res.status).toBe(403);
      expect(res.body.error).toContain('Multisig request must be approved');
      expect(mockBuildUnsignedClawbackRecovery).not.toHaveBeenCalled();
      expect(mockDb.query).toHaveBeenCalledTimes(3);
    });

    it('builds recovery XDR and records audit_log for a passed governance proposal', async () => {
      mockDb.query
        .mockResolvedValueOnce([{ role: 'admin' }])
        .mockResolvedValueOnce([{ asset_code: 'ECO', asset_issuer: issuerKeypair.publicKey() }])
        .mockResolvedValueOnce([{ id: proposalId, status: 'passed' }])
        .mockResolvedValueOnce([]);
      mockBuildUnsignedClawbackRecovery.mockResolvedValueOnce('recovery-xdr-proposal');

      const res = await request(app)
        .post('/api/v1/tokens/clawback/build-recovery')
        .set('Authorization', authHeader())
        .send({ ...baseBody, proposalId });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        data: {
          xdr: 'recovery-xdr-proposal',
          approvedBy: { type: 'proposal', id: proposalId, status: 'passed' },
        },
      });
      expect(mockBuildUnsignedClawbackRecovery).toHaveBeenCalledWith({
        issuerPublicKey: issuerKeypair.publicKey(),
        assetCode: 'ECO',
        fromPublicKey: oldWalletKeypair.publicKey(),
        toPublicKey: newWalletKeypair.publicKey(),
        amount: '50',
        memo: undefined,
      });
      expect(mockDb.query).toHaveBeenNthCalledWith(
        4,
        expect.stringContaining('INSERT INTO audit_log'),
        expect.arrayContaining([
          adminKeypair.publicKey(),
          'token_clawback_recovery',
          'token',
          `ECO:${issuerKeypair.publicKey()}`,
        ])
      );
    });

    it('builds recovery XDR and records audit_log for an approved multisig request', async () => {
      mockDb.query
        .mockResolvedValueOnce([{ role: 'treasurer' }])
        .mockResolvedValueOnce([{ asset_code: 'ECO', asset_issuer: issuerKeypair.publicKey() }])
        .mockResolvedValueOnce([{ id: multisigRequestId, status: 'approved' }])
        .mockResolvedValueOnce([]);
      mockBuildUnsignedClawbackRecovery.mockResolvedValueOnce('recovery-xdr-multisig');

      const res = await request(app)
        .post('/api/v1/tokens/clawback/build-recovery')
        .set('Authorization', authHeader())
        .send({ ...baseBody, multisigRequestId });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        data: {
          xdr: 'recovery-xdr-multisig',
          approvedBy: { type: 'multisig', id: multisigRequestId, status: 'approved' },
        },
      });
      expect(mockDb.query).toHaveBeenNthCalledWith(
        4,
        expect.stringContaining('INSERT INTO audit_log'),
        expect.arrayContaining([
          adminKeypair.publicKey(),
          'token_clawback_recovery',
          'token',
          `ECO:${issuerKeypair.publicKey()}`,
        ])
      );
    });

    it('returns 409 and skips audit_log when issuer lacks AUTH_CLAWBACK_ENABLED', async () => {
      mockDb.query
        .mockResolvedValueOnce([{ role: 'admin' }])
        .mockResolvedValueOnce([{ asset_code: 'ECO', asset_issuer: issuerKeypair.publicKey() }])
        .mockResolvedValueOnce([{ id: proposalId, status: 'passed' }]);
      mockBuildUnsignedClawbackRecovery.mockRejectedValueOnce(
        new StellarError('issuer account does not have AUTH_CLAWBACK_ENABLED set.', {
          status: 409,
        })
      );

      const res = await request(app)
        .post('/api/v1/tokens/clawback/build-recovery')
        .set('Authorization', authHeader())
        .send({ ...baseBody, proposalId });

      expect(res.status).toBe(409);
      expect(res.body.error).toContain('AUTH_CLAWBACK_ENABLED');
      expect(mockDb.query).toHaveBeenCalledTimes(3);
    });
  });
});
