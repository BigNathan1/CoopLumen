import {
  Account,
  Keypair,
  Networks,
  Operation,
  Transaction,
  TransactionBuilder,
} from '@stellar/stellar-sdk';

jest.mock('../stellar', () => ({
  StellarService: {
    getNetwork: jest.fn().mockReturnValue('Test SDF Network ; September 2015'),
    loadAccount: jest.fn(),
    submitTransaction: jest.fn(),
  },
}));

jest.mock('../../cache/balances', () => ({
  invalidateBalanceCache: jest.fn().mockResolvedValue(undefined),
}));

import { StellarService } from '../stellar';
import { buildBatchPayment } from '../batchPayments';

const mockLoadAccount = StellarService.loadAccount as jest.Mock;
const sender = Keypair.random();
const issuer = Keypair.random().publicKey();
const withTrust = Keypair.random().publicKey();
const withoutTrust = Keypair.random().publicKey();

describe('buildBatchPayment with claimable balance fallback', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    (StellarService.getNetwork as jest.Mock).mockReturnValue(Networks.TESTNET);
  });

  it('uses payment for recipients with a trustline and createClaimableBalance for those without', async () => {
    mockLoadAccount.mockImplementation((pk: string) => {
      if (pk === sender.publicKey()) {
        return Promise.resolve(new Account(sender.publicKey(), '10'));
      }
      if (pk === withTrust) {
        return Promise.resolve({
          balances: [
            {
              asset_type: 'credit_alphanum4',
              asset_code: 'COOP',
              asset_issuer: issuer,
              balance: '5.0000000',
            },
          ],
        });
      }
      return Promise.resolve({
        balances: [{ asset_type: 'native', balance: '10.0000000' }],
      });
    });

    const xdr = await buildBatchPayment({
      senderPublicKey: sender.publicKey(),
      useClaimableBalanceFallback: true,
      payments: [
        { destinationPublicKey: withTrust, assetCode: 'COOP', assetIssuer: issuer, amount: '20' },
        {
          destinationPublicKey: withoutTrust,
          assetCode: 'COOP',
          assetIssuer: issuer,
          amount: '15',
        },
        { destinationPublicKey: withoutTrust, assetCode: 'XLM', assetIssuer: '', amount: '2' },
      ],
    });

    const tx = TransactionBuilder.fromXDR(xdr, Networks.TESTNET) as Transaction;
    expect(tx.operations).toHaveLength(3);
    expect(tx.operations[0].type).toBe('payment');
    expect(tx.operations[1].type).toBe('createClaimableBalance');
    const claimOp = tx.operations[1] as Operation.CreateClaimableBalance;
    expect(claimOp.amount).toBe('15.0000000');
    expect(claimOp.claimants[0].destination).toBe(withoutTrust);
    expect(tx.operations[2].type).toBe('payment');
  });

  it('sends a claimable balance to a recipient account that does not exist yet', async () => {
    mockLoadAccount.mockImplementation((pk: string) => {
      if (pk === sender.publicKey()) return Promise.resolve(new Account(sender.publicKey(), '10'));
      return Promise.reject(Object.assign(new Error('Not Found'), { response: { status: 404 } }));
    });

    const xdr = await buildBatchPayment({
      senderPublicKey: sender.publicKey(),
      useClaimableBalanceFallback: true,
      payments: [
        {
          destinationPublicKey: withoutTrust,
          assetCode: 'COOP',
          assetIssuer: issuer,
          amount: '15',
        },
      ],
    });

    const tx = TransactionBuilder.fromXDR(xdr, Networks.TESTNET) as Transaction;
    expect(tx.operations[0].type).toBe('createClaimableBalance');
  });

  it('fails instead of falling back when Horizon errors for another reason', async () => {
    mockLoadAccount.mockImplementation((pk: string) => {
      if (pk === sender.publicKey()) return Promise.resolve(new Account(sender.publicKey(), '10'));
      return Promise.reject(
        Object.assign(new Error('Service Unavailable'), { response: { status: 503 } })
      );
    });

    await expect(
      buildBatchPayment({
        senderPublicKey: sender.publicKey(),
        useClaimableBalanceFallback: true,
        payments: [
          {
            destinationPublicKey: withoutTrust,
            assetCode: 'COOP',
            assetIssuer: issuer,
            amount: '15',
          },
        ],
      })
    ).rejects.toBeDefined();
  });
});
