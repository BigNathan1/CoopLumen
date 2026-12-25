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
      multisigRequestId,
    };
    const communityRow = { asset_code: 'ECO', asset_issuer: issuerKeypair.publicKey() };
    const approvedPayload = {
      issuerPublicKey: issuerKeypair.publicKey(),
      assetCode: 'ECO',
      fromPublicKey: oldWalletKeypair.publicKey(),
      toPublicKey: newWalletKeypair.publicKey(),
      amount: '50',
    };

    function multisigRow(overrides: Record<string, unknown> = {}) {
      return {
        id: multisigRequestId,
        status: 'approved',
        action: 'clawback_recovery',
        payload: approvedPayload,
        ...overrides,
      };
    }

    function post(body: Record<string, unknown> = baseBody) {
      return request(app)
        .post('/api/v1/tokens/clawback/build-recovery')
        .set('Authorization', authHeader())
        .send(body);
    }

    it('rejects unauthenticated requests with 401', async () => {
      const res = await request(app).post('/api/v1/tokens/clawback/build-recovery').send(baseBody);

      expect(res.status).toBe(401);
      expect(mockBuildUnsignedClawbackRecovery).not.toHaveBeenCalled();
    });

    it('rejects members without admin or treasurer role with 403', async () => {
      mockDb.query.mockResolvedValueOnce([{ role: 'member' }]);

      const res = await post();

      expect(res.status).toBe(403);
      expect(mockBuildUnsignedClawbackRecovery).not.toHaveBeenCalled();
    });

    it('requires a multisigRequestId', async () => {
      const { multisigRequestId: _omit, ...withoutApproval } = baseBody;

      const res = await post(withoutApproval);

      expect(res.status).toBe(400);
      expect(mockBuildUnsignedClawbackRecovery).not.toHaveBeenCalled();
    });

    it('does not accept a governance proposal as authorization', async () => {
      const { multisigRequestId: _omit, ...withoutApproval } = baseBody;

      const res = await post({ ...withoutApproval, proposalId });

      expect(res.status).toBe(400);
      expect(mockBuildUnsignedClawbackRecovery).not.toHaveBeenCalled();
    });

    it('rejects when fromPublicKey and toPublicKey are identical', async () => {
      const res = await post({ ...baseBody, toPublicKey: baseBody.fromPublicKey });

      expect(res.status).toBe(400);
      expect(mockBuildUnsignedClawbackRecovery).not.toHaveBeenCalled();
    });

    it('returns 404 when the multisig request is not in this community', async () => {
      mockDb.query
        .mockResolvedValueOnce([{ role: 'admin' }])
        .mockResolvedValueOnce([communityRow])
        .mockResolvedValueOnce([]);

      const res = await post();

      expect(res.status).toBe(404);
      expect(mockBuildUnsignedClawbackRecovery).not.toHaveBeenCalled();
    });

    it('rejects an approved multisig request made for an unrelated action', async () => {
      mockDb.query
        .mockResolvedValueOnce([{ role: 'admin' }])
        .mockResolvedValueOnce([communityRow])
        .mockResolvedValueOnce([multisigRow({ action: 'payment' })]);

      const res = await post();

      expect(res.status).toBe(403);
      expect(res.body.error).toContain('clawback_recovery');
      expect(mockBuildUnsignedClawbackRecovery).not.toHaveBeenCalled();
    });

    it('rejects when the multisig request has not been approved', async () => {
      mockDb.query
        .mockResolvedValueOnce([{ role: 'treasurer' }])
        .mockResolvedValueOnce([communityRow])
        .mockResolvedValueOnce([multisigRow({ status: 'pending' })]);

      const res = await post();

      expect(res.status).toBe(403);
      expect(res.body.error).toContain('Multisig request must be approved');
      expect(mockBuildUnsignedClawbackRecovery).not.toHaveBeenCalled();
    });

    it('rejects an amount other than the approved one', async () => {
      mockDb.query
        .mockResolvedValueOnce([{ role: 'admin' }])
        .mockResolvedValueOnce([communityRow])
        .mockResolvedValueOnce([multisigRow()]);

      const res = await post({ ...baseBody, amount: '5000' });

      expect(res.status).toBe(403);
      expect(res.body.error).toContain('does not match');
      expect(mockBuildUnsignedClawbackRecovery).not.toHaveBeenCalled();
    });

    it('rejects a destination other than the approved one', async () => {
      mockDb.query
        .mockResolvedValueOnce([{ role: 'admin' }])
        .mockResolvedValueOnce([communityRow])
        .mockResolvedValueOnce([multisigRow()]);

      const res = await post({ ...baseBody, toPublicKey: adminKeypair.publicKey() });

      expect(res.status).toBe(403);
      expect(res.body.error).toContain('does not match');
      expect(mockBuildUnsignedClawbackRecovery).not.toHaveBeenCalled();
    });

    it('builds recovery XDR, spends the approval and records audit_log', async () => {
      mockDb.query
        .mockResolvedValueOnce([{ role: 'treasurer' }])
        .mockResolvedValueOnce([communityRow])
        .mockResolvedValueOnce([
          multisigRow({ payload: { ...approvedPayload, amount: '50.0000000' } }),
        ])
        .mockResolvedValueOnce([{ id: 'audit-1' }]);
      mockBuildUnsignedClawbackRecovery.mockResolvedValueOnce('recovery-xdr-multisig');

      const res = await post();

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        data: {
          xdr: 'recovery-xdr-multisig',
          approvedBy: { type: 'multisig', id: multisigRequestId, status: 'approved' },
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
      const [sql, params] = mockDb.query.mock.calls[3] as [string, unknown[]];
      expect(sql).toContain('INSERT INTO clawback_recoveries');
      expect(sql).toContain('ON CONFLICT (multisig_request_id) DO NOTHING');
      expect(sql).toContain('INSERT INTO audit_log');
      expect(params).toEqual(
        expect.arrayContaining([
          multisigRequestId,
          adminKeypair.publicKey(),
          `ECO:${issuerKeypair.publicKey()}`,
        ])
      );
    });

    it('returns 409 when the approval was already used for a recovery', async () => {
      mockDb.query
        .mockResolvedValueOnce([{ role: 'admin' }])
        .mockResolvedValueOnce([communityRow])
        .mockResolvedValueOnce([multisigRow({ status: 'executed' })])
        .mockResolvedValueOnce([]);
      mockBuildUnsignedClawbackRecovery.mockResolvedValueOnce('recovery-xdr-again');

      const res = await post();

      expect(res.status).toBe(409);
      expect(res.body.error).toContain('already been used');
      expect(res.body.data).toBeNull();
    });

    it('returns 409 and spends nothing when issuer lacks AUTH_CLAWBACK_ENABLED', async () => {
      mockDb.query
        .mockResolvedValueOnce([{ role: 'admin' }])
        .mockResolvedValueOnce([communityRow])
        .mockResolvedValueOnce([multisigRow()]);
      mockBuildUnsignedClawbackRecovery.mockRejectedValueOnce(
        new StellarError('issuer account does not have AUTH_CLAWBACK_ENABLED set.', {
          status: 409,
        })
      );

      const res = await post();

      expect(res.status).toBe(409);
      expect(res.body.error).toContain('AUTH_CLAWBACK_ENABLED');
      expect(mockDb.query).toHaveBeenCalledTimes(3);
    });
  });
});
