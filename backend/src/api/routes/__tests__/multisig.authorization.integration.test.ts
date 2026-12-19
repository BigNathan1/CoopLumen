/**
 * Integration test: multisig request authorization and signature checks.
 * Runs against a real PostgreSQL instance; only Horizon is mocked.
 */

import request from 'supertest';
import { Pool, PoolClient } from 'pg';
import { Account, Asset, Keypair, Operation, TransactionBuilder } from '@stellar/stellar-sdk';
import app from '../../../app';
import {
  makeTestPool,
  truncateAll,
  createCommunity,
  createMember,
} from '../../../testing/fixtures';
import { createSessionToken } from '../../utils/sessionToken';
import { StellarService } from '../../../contracts/stellar';
import * as transactions from '../../../contracts/transactions';

const RUN = Boolean(process.env.DATABASE_URL);
const describeIf = RUN ? describe : describe.skip;

const NETWORK = StellarService.getNetworkPassphrase();
const treasury = Keypair.random();
const treasurerA = Keypair.random();
const treasurerB = Keypair.random();
const admin = Keypair.random();
const plainMember = Keypair.random();
const outsider = Keypair.random();

const auth = (kp: Keypair) => `Bearer ${createSessionToken(kp.publicKey()).token}`;

function buildPayment(amount = '10'): string {
  return new TransactionBuilder(new Account(treasury.publicKey(), '100'), {
    fee: '100',
    networkPassphrase: NETWORK,
  })
    .addOperation(
      Operation.payment({ destination: outsider.publicKey(), asset: Asset.native(), amount })
    )
    .setTimeout(0)
    .build()
    .toXDR();
}

function sign(envelopeXdr: string, kp: Keypair): string {
  const tx = TransactionBuilder.fromXDR(envelopeXdr, NETWORK);
  tx.sign(kp);
  return tx.toXDR();
}

function hashOf(envelopeXdr: string): string {
  return TransactionBuilder.fromXDR(envelopeXdr, NETWORK).hash().toString('hex');
}

describeIf('multisig authorization integration', () => {
  let pool: Pool;
  let client: PoolClient;
  let communityId: string;

  beforeAll(() => {
    pool = makeTestPool();
  });

  afterAll(async () => {
    await pool.end();
  });

  beforeEach(async () => {
    client = await pool.connect();
    const community = await createCommunity(client, {
      issuerPublicKey: treasury.publicKey(),
      assetIssuer: treasury.publicKey(),
    });
    communityId = community.id;
    await createMember(client, communityId, treasurerA.publicKey(), 'treasurer');
    await createMember(client, communityId, treasurerB.publicKey(), 'treasurer');
    await createMember(client, communityId, admin.publicKey(), 'admin');
    await createMember(client, communityId, plainMember.publicKey(), 'member');
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await truncateAll(client);
    client.release();
  });

  async function propose(kp: Keypair = treasurerA, extra: Record<string, unknown> = {}) {
    return request(app)
      .post(`/api/v1/multisig/community/${communityId}`)
      .set('Authorization', auth(kp))
      .send({
        action: 'payment',
        title: 'Pay the supplier',
        transaction_xdr: buildPayment(),
        ...extra,
      });
  }

  async function createRequest(): Promise<{ id: string; xdr: string }> {
    const res = await propose();
    expect(res.status).toBe(201);
    return { id: res.body.data.id, xdr: res.body.data.transaction_xdr };
  }

  async function approve(id: string, kp: Keypair, signedXdr?: string) {
    return request(app)
      .post(`/api/v1/multisig/requests/${id}/approve`)
      .set('Authorization', auth(kp))
      .send(signedXdr === undefined ? {} : { signed_xdr: signedXdr });
  }

  async function currentXdr(id: string): Promise<string> {
    const { rows } = await client.query(
      'SELECT transaction_xdr FROM multisig_requests WHERE id = $1',
      [id]
    );
    return rows[0].transaction_xdr;
  }

  async function approveFully(id: string): Promise<void> {
    expect((await approve(id, treasurerA, sign(await currentXdr(id), treasurerA))).status).toBe(
      200
    );
    expect((await approve(id, treasurerB, sign(await currentXdr(id), treasurerB))).status).toBe(
      200
    );
  }

  describe('authentication', () => {
    it.each([
      ['post', '/api/v1/multisig/community/00000000-0000-0000-0000-000000000000'],
      ['post', '/api/v1/multisig/propose'],
      ['post', '/api/v1/multisig/requests/00000000-0000-0000-0000-000000000000/approve'],
      ['post', '/api/v1/multisig/requests/00000000-0000-0000-0000-000000000000/reject'],
      ['post', '/api/v1/multisig/requests/00000000-0000-0000-0000-000000000000/execute'],
      ['post', '/api/v1/multisig/00000000-0000-0000-0000-000000000000/sign'],
      ['post', '/api/v1/multisig/00000000-0000-0000-0000-000000000000/reject'],
      ['post', '/api/v1/multisig/00000000-0000-0000-0000-000000000000/execute'],
    ])('rejects unauthenticated %s %s with 401', async (_method, path) => {
      const res = await request(app).post(path).send({});
      expect(res.status).toBe(401);
    });
  });

  describe('create', () => {
    it('lets a treasurer propose and records them as the proposer', async () => {
      const res = await propose(treasurerA);
      expect(res.status).toBe(201);
      expect(res.body.data.proposer_address).toBe(treasurerA.publicKey());
      expect(res.body.data.required_signatures).toBe(2);
      expect(res.body.data.current_signatures).toBe(0);
    });

    it.each([
      ['a plain member', plainMember],
      ['a non-member', outsider],
    ])('forbids %s from proposing', async (_label, kp) => {
      expect((await propose(kp)).status).toBe(403);
    });

    it('forbids naming someone else as the proposer', async () => {
      const res = await propose(treasurerA, { proposer_address: treasurerB.publicKey() });
      expect(res.status).toBe(403);
    });

    it('does not let a request lower the community threshold', async () => {
      await client.query(
        `INSERT INTO community_settings (community_id, settings) VALUES ($1, $2)`,
        [communityId, JSON.stringify({ multisig: { threshold: 3 } })]
      );
      expect((await propose(treasurerA, { required_signatures: 1 })).status).toBe(422);
      const res = await propose(treasurerA);
      expect(res.status).toBe(201);
      expect(res.body.data.required_signatures).toBe(3);
    });

    it('rejects transaction XDR that does not parse', async () => {
      expect((await propose(treasurerA, { transaction_xdr: 'not-xdr' })).status).toBe(422);
    });
  });

  describe('approve', () => {
    it('forbids non-signers', async () => {
      const { id, xdr } = await createRequest();
      expect((await approve(id, plainMember, sign(xdr, plainMember))).status).toBe(403);
      expect((await approve(id, outsider, sign(xdr, outsider))).status).toBe(403);
    });

    it('requires a signed transaction when the request has one', async () => {
      const { id } = await createRequest();
      expect((await approve(id, treasurerA)).status).toBe(422);
    });

    it('rejects a swapped transaction', async () => {
      const { id } = await createRequest();
      const res = await approve(id, treasurerA, sign(buildPayment('9999'), treasurerA));
      expect(res.status).toBe(422);
      expect(res.body.error).toMatch(/different transaction/);
      expect(await currentXdr(id)).not.toContain(sign(buildPayment('9999'), treasurerA));
    });

    it('rejects an envelope signed by someone other than the approver', async () => {
      const { id, xdr } = await createRequest();
      expect((await approve(id, treasurerA, sign(xdr, treasurerB))).status).toBe(422);
    });

    it('counts each signer once and approves at the threshold', async () => {
      const { id, xdr } = await createRequest();

      const first = await approve(id, treasurerA, sign(xdr, treasurerA));
      expect(first.status).toBe(200);
      expect(first.body.data).toEqual(
        expect.objectContaining({ current_signatures: 1, status: 'pending' })
      );

      const again = await approve(id, treasurerA, sign(xdr, treasurerA));
      expect(again.status).toBe(409);

      const second = await approve(id, treasurerB, sign(await currentXdr(id), treasurerB));
      expect(second.status).toBe(200);
      expect(second.body.data).toEqual(
        expect.objectContaining({ current_signatures: 2, status: 'approved' })
      );

      const stored = TransactionBuilder.fromXDR(await currentXdr(id), NETWORK);
      expect(stored.signatures).toHaveLength(2);
      expect(hashOf(await currentXdr(id))).toBe(hashOf(xdr));

      const { rows } = await client.query(
        'SELECT signer_address FROM multisig_approvals WHERE request_id = $1 ORDER BY signer_address',
        [id]
      );
      expect(rows.map((r) => r.signer_address).sort()).toEqual(
        [treasurerA.publicKey(), treasurerB.publicKey()].sort()
      );
    });

    it('expires a request past its deadline instead of approving it', async () => {
      const { id, xdr } = await createRequest();
      await client.query(
        `UPDATE multisig_requests SET expires_at = NOW() - INTERVAL '1 minute' WHERE id = $1`,
        [id]
      );
      expect((await approve(id, treasurerA, sign(xdr, treasurerA))).status).toBe(409);
      const { rows } = await client.query('SELECT status FROM multisig_requests WHERE id = $1', [
        id,
      ]);
      expect(rows[0].status).toBe('expired');
    });

    it('lists approvals on the request detail', async () => {
      const { id, xdr } = await createRequest();
      await approve(id, treasurerA, sign(xdr, treasurerA));
      const res = await request(app).get(`/api/v1/multisig/requests/${id}`);
      expect(res.status).toBe(200);
      expect(res.body.data.approvals).toEqual([
        expect.objectContaining({ signer_address: treasurerA.publicKey() }),
      ]);
    });
  });

  describe('reject', () => {
    async function reject(id: string, kp: Keypair) {
      return request(app)
        .post(`/api/v1/multisig/requests/${id}/reject`)
        .set('Authorization', auth(kp))
        .send({ reason: 'no' });
    }

    it('forbids non-signers', async () => {
      const { id } = await createRequest();
      expect((await reject(id, plainMember)).status).toBe(403);
      expect((await reject(id, outsider)).status).toBe(403);
    });

    it('records which signer rejected', async () => {
      const { id } = await createRequest();
      const res = await reject(id, admin);
      expect(res.status).toBe(200);
      expect(res.body.data).toEqual(
        expect.objectContaining({ status: 'rejected', rejected_by: admin.publicKey() })
      );
    });

    it('lets the proposer withdraw their own request', async () => {
      const { id } = await createRequest();
      const res = await reject(id, treasurerA);
      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe('cancelled');
    });
  });

  describe('execute', () => {
    async function execute(id: string, kp: Keypair, body: Record<string, unknown> = {}) {
      return request(app)
        .post(`/api/v1/multisig/requests/${id}/execute`)
        .set('Authorization', auth(kp))
        .send(body);
    }

    it('refuses to execute before the threshold is met', async () => {
      const { id, xdr } = await createRequest();
      const res = await execute(id, treasurerA, { stellar_tx_hash: hashOf(xdr) });
      expect(res.status).toBe(409);
    });

    it('forbids non-signers', async () => {
      const { id } = await createRequest();
      await approveFully(id);
      expect((await execute(id, plainMember)).status).toBe(403);
    });

    it('rejects a hash that is not the request transaction', async () => {
      const { id } = await createRequest();
      await approveFully(id);
      const res = await execute(id, treasurerA, { stellar_tx_hash: hashOf(buildPayment('1')) });
      expect(res.status).toBe(422);
    });

    it('rejects a matching hash that Horizon reports as failed', async () => {
      const { id, xdr } = await createRequest();
      await approveFully(id);
      jest
        .spyOn(StellarService, 'getTransaction')
        .mockResolvedValue({ successful: false } as never);
      const res = await execute(id, treasurerA, { stellar_tx_hash: hashOf(xdr) });
      expect(res.status).toBe(422);
    });

    it('records a verified, successful transaction', async () => {
      const { id, xdr } = await createRequest();
      await approveFully(id);
      jest
        .spyOn(StellarService, 'getTransaction')
        .mockResolvedValue({ successful: true, source_account: treasury.publicKey() } as never);
      const res = await execute(id, treasurerB, { stellar_tx_hash: hashOf(xdr) });
      expect(res.status).toBe(200);
      expect(res.body.data).toEqual(
        expect.objectContaining({ status: 'executed', stellar_tx_hash: hashOf(xdr) })
      );
    });

    it('submits the co-signed stored envelope when no hash is given', async () => {
      const { id, xdr } = await createRequest();
      await approveFully(id);
      const submit = jest.spyOn(transactions, 'submitSignedXdr').mockResolvedValue(hashOf(xdr));
      const res = await execute(id, admin);
      expect(res.status).toBe(200);
      expect(submit).toHaveBeenCalledWith(await currentXdr(id));
      expect(res.body.data.status).toBe('executed');
    });

    it('refuses to submit a different signed transaction', async () => {
      const { id } = await createRequest();
      await approveFully(id);
      const submit = jest.spyOn(transactions, 'submitSignedXdr');
      const res = await execute(id, treasurerA, {
        signed_xdr: sign(buildPayment('9999'), treasurerA),
      });
      expect(res.status).toBe(422);
      expect(submit).not.toHaveBeenCalled();
    });
  });
});
