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

const issuer = Keypair.random().publicKey();
const sender = Keypair.random().publicKey();

describe('DEX swap routes', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    mockGetNetwork.mockReturnValue(Networks.TESTNET);
    mockCall.mockImplementation((_name: string, fn: () => unknown) => fn());
  });

  it('returns a swap quote with slippage bounds', async () => {
    const call = jest.fn().mockResolvedValue({
      records: [{ destination_amount: '20.0000000', path: [] }],
    });
    mockGetServer.mockReturnValue({
      strictSendPaths: jest.fn().mockReturnValue({ call }),
    });

    const res = await request(app).get('/api/v1/tokens/swap/quote').query({
      sourceCode: 'COOP',
      sourceIssuer: issuer,
      destCode: 'XLM',
      amount: '5',
      slippageBps: 50,
    });

    expect(res.status).toBe(200);
    expect(res.body.data.destinationAmount).toBe('20.0000000');
    expect(res.body.data.minDestinationAmount).toBe('19.9000000');
  });

  it('returns empty no_path metadata when no market exists', async () => {
    const call = jest.fn().mockResolvedValue({ records: [] });
    mockGetServer.mockReturnValue({
      strictSendPaths: jest.fn().mockReturnValue({ call }),
    });

    const res = await request(app).get('/api/v1/tokens/swap/quote').query({
      sourceCode: 'COOP',
      sourceIssuer: issuer,
      destCode: 'XLM',
      amount: '5',
    });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ data: null, meta: { emptyReason: 'no_path' } });
  });

  it('rejects out-of-range slippageBps with 400', async () => {
    const res = await request(app).get('/api/v1/tokens/swap/quote').query({
      sourceCode: 'COOP',
      sourceIssuer: issuer,
      destCode: 'XLM',
      amount: '5',
      slippageBps: 9000,
    });

    expect(res.status).toBe(400);
  });

  it('builds an unsigned pathPaymentStrictSend transaction', async () => {
    mockLoadAccount.mockResolvedValue(new Account(sender, '1'));

    const res = await request(app).post('/api/v1/tokens/swap/build').send({
      senderPublicKey: sender,
      sourceCode: 'COOP',
      sourceIssuer: issuer,
      destCode: 'XLM',
      amount: '5',
      destMin: '19.9',
    });

    expect(res.status).toBe(200);
    const tx = TransactionBuilder.fromXDR(res.body.data.xdr, Networks.TESTNET) as Transaction;
    expect(tx.operations[0].type).toBe('pathPaymentStrictSend');
  });
});
