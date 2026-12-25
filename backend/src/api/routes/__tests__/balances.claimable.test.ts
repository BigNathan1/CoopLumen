import request from 'supertest';
import { Account, Keypair, Networks, Transaction, TransactionBuilder } from '@stellar/stellar-sdk';
import app from '../../../app';
import { StellarService } from '../../../contracts/stellar';

jest.mock('../../../contracts/stellar', () => ({
  StellarService: {
    getServer: jest.fn(),
    getNetwork: jest.fn().mockReturnValue('Test SDF Network ; September 2015'),
    loadAccount: jest.fn(),
    call: jest.fn((_name: string, fn: () => unknown) => fn()),
  },
}));

const mockGetServer = StellarService.getServer as jest.Mock;
const mockLoadAccount = StellarService.loadAccount as jest.Mock;
const mockGetNetwork = StellarService.getNetwork as jest.Mock;
const mockCall = StellarService.call as jest.Mock;

const member = Keypair.random().publicKey();
const issuer = Keypair.random().publicKey();
const BALANCE_ID = '00000000' + 'a'.repeat(64);

describe('Claimable balances endpoints', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    mockGetNetwork.mockReturnValue(Networks.TESTNET);
    mockCall.mockImplementation((_name: string, fn: () => unknown) => fn());
  });

  it('lists pending claimable balances for an account', async () => {
    const call = jest.fn().mockResolvedValue({
      records: [
        {
          id: BALANCE_ID,
          asset: `COOP:${issuer}`,
          amount: '25.0000000',
          sponsor: issuer,
        },
        {
          id: '00000000' + 'b'.repeat(64),
          asset: 'native',
          amount: '5.0000000',
          sponsor: issuer,
        },
      ],
    });
    mockGetServer.mockReturnValue({
      claimableBalances: () => ({
        claimant: () => ({ limit: () => ({ call }) }),
      }),
    });

    const res = await request(app).get(`/api/v1/balances/${member}/claimable`);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([
      {
        id: BALANCE_ID,
        assetCode: 'COOP',
        assetIssuer: issuer,
        amount: '25.0000000',
        sponsor: issuer,
      },
      {
        id: '00000000' + 'b'.repeat(64),
        assetCode: 'XLM',
        assetIssuer: null,
        amount: '5.0000000',
        sponsor: issuer,
      },
    ]);
  });

  it('builds a single unsigned transaction with changeTrust and claimClaimableBalance', async () => {
    const acct = new Account(member, '10');
    mockLoadAccount.mockResolvedValue({
      ...acct,
      accountId: () => acct.accountId(),
      sequenceNumber: () => acct.sequenceNumber(),
      incrementSequenceNumber: () => acct.incrementSequenceNumber(),
      balances: [{ asset_type: 'native', balance: '10.0000000' }],
    });

    const res = await request(app).post('/api/v1/balances/claimable/build-claim').send({
      claimantPublicKey: member,
      balanceId: BALANCE_ID,
      assetCode: 'COOP',
      assetIssuer: issuer,
    });

    expect(res.status).toBe(200);
    const tx = TransactionBuilder.fromXDR(res.body.data.xdr, Networks.TESTNET) as Transaction;
    expect(tx.operations).toHaveLength(2);
    expect(tx.operations[0].type).toBe('changeTrust');
    expect(tx.operations[1].type).toBe('claimClaimableBalance');
  });
});
