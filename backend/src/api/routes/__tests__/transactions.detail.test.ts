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

jest.mock('../../../db', () => ({
  db: {
    connect: jest.fn().mockResolvedValue(undefined),
    query: jest.fn(),
    transaction: jest.fn(),
    ping: jest.fn().mockResolvedValue(true),
    end: jest.fn().mockResolvedValue(undefined),
  },
}));

jest.mock('../../../utils/logger', () => ({
  logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn() },
}));

import app from '../../../app';
import { db } from '../../../db';
import { StellarService } from '../../../contracts/stellar';

const mockQuery = db.query as jest.Mock;

describe('GET /api/v1/transactions/:hash (decoded operations and context)', () => {
  const source = Keypair.random().publicKey();
  const dest = Keypair.random().publicKey();

  const stellar = StellarService as unknown as { network: string; server: unknown };
  const originalNetwork = stellar.network;
  const originalServer = stellar.server;

  beforeEach(() => {
    jest.clearAllMocks();
    stellar.network = Networks.TESTNET;
  });

  afterAll(() => {
    stellar.network = originalNetwork;
    stellar.server = originalServer;
  });

  it('attaches decoded operations and related loan/proposal links in meta', async () => {
    const tx = new TransactionBuilder(new Account(source, '10'), {
      fee: '100',
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(
        Operation.payment({
          destination: dest,
          asset: Asset.native(),
          amount: '5.0000000',
        })
      )
      .addMemo(Memo.text('Repay'))
      .setTimeout(30)
      .build();

    const hash = 'c'.repeat(64);
    const mockTxRecord = {
      id: hash,
      hash,
      ledger: 500,
      created_at: '2026-03-04T09:30:00Z',
      source_account: source,
      fee_charged: '100',
      successful: true,
      memo_type: 'text',
      memo: 'Repay',
      operation_count: 1,
      envelope_xdr: tx.toXDR(),
    };

    const call = jest.fn().mockResolvedValue(mockTxRecord);
    stellar.server = {
      transactions: jest.fn().mockReturnValue({ transaction: jest.fn().mockReturnValue({ call }) }),
    };

    mockQuery
      .mockResolvedValueOnce([{ loan_id: 'loan-1', community_id: 'comm-1' }])
      .mockResolvedValueOnce([{ id: 'prop-1', title: 'Solar upgrade', community_id: 'comm-1' }]);

    const res = await request(app).get(`/api/v1/transactions/${hash}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual(mockTxRecord);
    expect(res.body.meta.decoded.operations).toHaveLength(1);
    expect(res.body.meta.decoded.operations[0].type).toBe('payment');
    expect(res.body.meta.related).toEqual({
      loans: [{ id: 'loan-1', communityId: 'comm-1' }],
      proposals: [{ id: 'prop-1', title: 'Solar upgrade', communityId: 'comm-1' }],
    });
  });
});
