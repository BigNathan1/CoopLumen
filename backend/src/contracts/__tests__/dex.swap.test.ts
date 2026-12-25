import {
  Account,
  Keypair,
  Networks,
  Operation,
  Transaction,
  TransactionBuilder,
} from '@stellar/stellar-sdk';
import { buildUnsignedSwapTransaction, computeMinReceived, findStrictSendSwapQuote } from '../dex';
import { StellarService } from '../stellar';

jest.mock('../stellar', () => ({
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

describe('DEX strict-send swap helpers', () => {
  const issuer = Keypair.random().publicKey();
  const sender = Keypair.random().publicKey();

  beforeEach(() => {
    jest.resetAllMocks();
    mockGetNetwork.mockReturnValue(Networks.TESTNET);
    mockCall.mockImplementation((_name: string, fn: () => unknown) => fn());
  });

  it('computes slippage-adjusted minimum received amounts accurately', () => {
    expect(computeMinReceived('100.0000000', 50)).toBe('99.5000000');
    expect(computeMinReceived('100.0000000', 0)).toBe('100.0000000');
    expect(computeMinReceived('100.0000000', 1000)).toBe('90.0000000');
    expect(() => computeMinReceived('100', -1)).toThrow(/slippageBps/);
    expect(() => computeMinReceived('100', 5001)).toThrow(/slippageBps/);
  });

  it('picks the best strict-send path quote and returns minDestinationAmount', async () => {
    const call = jest.fn().mockResolvedValue({
      records: [
        { destination_amount: '40.0000000', path: [] },
        { destination_amount: '50.0000000', path: [{ asset_type: 'native' }] },
      ],
    });
    mockGetServer.mockReturnValue({
      strictSendPaths: jest.fn().mockReturnValue({ call }),
    });

    const quote = await findStrictSendSwapQuote({
      sourceAsset: { code: 'COOP', issuer },
      destAsset: { code: 'XLM' },
      sourceAmount: '10',
      slippageBps: 100,
    });

    expect(quote).not.toBeNull();
    expect(quote?.destinationAmount).toBe('50.0000000');
    expect(quote?.minDestinationAmount).toBe('49.5000000');
    expect(quote?.path).toEqual([{ assetType: 'native' }]);
  });

  it('returns null when Horizon reports no liquidity path', async () => {
    const call = jest.fn().mockResolvedValue({ records: [] });
    mockGetServer.mockReturnValue({
      strictSendPaths: jest.fn().mockReturnValue({ call }),
    });

    const quote = await findStrictSendSwapQuote({
      sourceAsset: { code: 'COOP', issuer },
      destAsset: { code: 'XLM' },
      sourceAmount: '10',
    });

    expect(quote).toBeNull();
  });

  it('builds an unsigned pathPaymentStrictSend transaction with destMin', async () => {
    mockLoadAccount.mockResolvedValue(new Account(sender, '5'));

    const xdr = await buildUnsignedSwapTransaction({
      senderPublicKey: sender,
      sourceAsset: { code: 'COOP', issuer },
      destAsset: { code: 'XLM' },
      sourceAmount: '10',
      destMin: '49.5000000',
    });

    const tx = TransactionBuilder.fromXDR(xdr, Networks.TESTNET) as Transaction;
    expect(tx.operations).toHaveLength(1);
    expect(tx.operations[0].type).toBe('pathPaymentStrictSend');
    const op = tx.operations[0] as Operation.PathPaymentStrictSend;
    expect(op.sendAmount).toBe('10.0000000');
    expect(op.destMin).toBe('49.5000000');
    expect(op.destination).toBe(sender);
  });
});
