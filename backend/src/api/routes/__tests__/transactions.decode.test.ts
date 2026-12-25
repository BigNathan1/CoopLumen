import request from 'supertest';
import {
  Account,
  Asset,
  Keypair,
  Memo,
  Networks,
  Operation,
  TransactionBuilder,
} from '@stellar/stellar-sdk';
import app from '../../../app';
import { StellarService } from '../../../contracts/stellar';

function buildTx(
  sourceKey: string,
  operation: ReturnType<typeof Operation.payment>,
  opts: { memo?: Memo; fee?: string; networkPassphrase?: string } = {}
): string {
  const account = new Account(sourceKey, '42');
  const builder = new TransactionBuilder(account, {
    fee: opts.fee ?? '100',
    networkPassphrase: opts.networkPassphrase ?? Networks.TESTNET,
  })
    .addOperation(operation)
    .setTimeout(300);

  if (opts.memo) {
    builder.addMemo(opts.memo);
  }

  return builder.build().toXDR();
}

describe('POST /api/v1/transactions/decode', () => {
  const source = Keypair.random().publicKey();
  const destination = Keypair.random().publicKey();
  const issuer = Keypair.random().publicKey();
  const coopAsset = new Asset('ECOLGS', issuer);

  beforeEach(() => {
    jest.spyOn(StellarService, 'getNetwork').mockReturnValue(Networks.TESTNET);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('decodes a payment transaction with memo and fee', async () => {
    const xdr = buildTx(
      source,
      Operation.payment({ destination, asset: coopAsset, amount: '50.0000000' }),
      { memo: Memo.text('Savings deposit'), fee: '200' }
    );

    const res = await request(app).post('/api/v1/transactions/decode').send({ xdr });

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      envelopeType: 'transaction',
      sourceAccount: source,
      fee: '200',
      feeXlm: '0.0000200',
      networkPassphrase: Networks.TESTNET,
      memo: { type: 'text', value: 'Savings deposit' },
      operationCount: 1,
    });
    expect(res.body.data.operations[0]).toMatchObject({
      type: 'payment',
      asset: `ECOLGS:${issuer}`,
      amount: '50.0000000',
      destination,
    });
  });

  it('decodes a changeTrust operation', async () => {
    const xdr = buildTx(source, Operation.changeTrust({ asset: coopAsset, limit: '1000' }));

    const res = await request(app).post('/api/v1/transactions/decode').send({ xdr });

    expect(res.status).toBe(200);
    expect(res.body.data.operations[0]).toMatchObject({
      type: 'changeTrust',
      asset: `ECOLGS:${issuer}`,
      limit: '1000.0000000',
    });
  });

  it('decodes a pathPaymentStrictSend operation', async () => {
    const xdr = buildTx(
      source,
      Operation.pathPaymentStrictSend({
        sendAsset: Asset.native(),
        sendAmount: '25.0000000',
        destination,
        destAsset: coopAsset,
        destMin: '10.0000000',
        path: [],
      })
    );

    const res = await request(app).post('/api/v1/transactions/decode').send({ xdr });

    expect(res.status).toBe(200);
    expect(res.body.data.operations[0]).toMatchObject({
      type: 'pathPaymentStrictSend',
      destination,
      asset: `ECOLGS:${issuer}`,
      amount: '25.0000000',
    });
  });

  it('decodes unknown/unspecialized operations without failing', async () => {
    const xdr = buildTx(
      source,
      Operation.clawback({ asset: coopAsset, from: destination, amount: '5.0000000' })
    );

    const res = await request(app).post('/api/v1/transactions/decode').send({ xdr });

    expect(res.status).toBe(200);
    expect(res.body.data.operations[0]).toMatchObject({
      type: 'clawback',
      summary: 'clawback operation',
    });
  });

  it('returns 400 with a readable message when XDR is invalid', async () => {
    const res = await request(app)
      .post('/api/v1/transactions/decode')
      .send({ xdr: 'not-valid-base64!!!' });

    expect(res.status).toBe(400);
    expect(res.body.data).toBeNull();
    expect(res.body.error).toMatch(/base64/i);
  });

  it('returns 400 when xdr is missing', async () => {
    const res = await request(app).post('/api/v1/transactions/decode').send({});

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Validation failed');
  });
});
