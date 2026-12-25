import {
  Account,
  Keypair,
  Networks,
  Operation,
  Transaction,
  TransactionBuilder,
} from '@stellar/stellar-sdk';
import {
  buildUnsignedIssueAsset,
  buildUnsignedSetHomeDomain,
  issueAsset,
  resolveHomeDomain,
} from '../assets';
import { StellarService } from '../stellar';

jest.mock('../stellar', () => ({
  StellarService: {
    getServer: jest.fn(),
    getNetwork: jest.fn().mockReturnValue('Test SDF Network ; September 2015'),
    loadAccount: jest.fn(),
    submitTransaction: jest.fn(),
  },
}));

jest.mock('../../cache/balances', () => ({
  invalidateBalanceCache: jest.fn().mockResolvedValue(undefined),
}));

const mockLoadAccount = StellarService.loadAccount as jest.Mock;
const mockSubmitTransaction = StellarService.submitTransaction as jest.Mock;

describe('issuer home_domain on asset issuance', () => {
  const issuer = Keypair.random();
  const distributor = Keypair.random();
  const originalDomain = process.env.STELLAR_HOME_DOMAIN;

  beforeEach(() => {
    mockLoadAccount.mockReset();
    mockSubmitTransaction.mockReset();
    mockLoadAccount.mockImplementation((pk: string) => Promise.resolve(new Account(pk, '1')));
    mockSubmitTransaction.mockResolvedValue({ hash: 'issue-hash', ledger: 42 });
    delete process.env.STELLAR_HOME_DOMAIN;
  });

  afterAll(() => {
    if (originalDomain !== undefined) {
      process.env.STELLAR_HOME_DOMAIN = originalDomain;
    } else {
      delete process.env.STELLAR_HOME_DOMAIN;
    }
  });

  it('includes a setOptions home_domain operation from STELLAR_HOME_DOMAIN in issueAsset', async () => {
    process.env.STELLAR_HOME_DOMAIN = 'cooplumen.org';

    await issueAsset({
      issuerSecret: issuer.secret(),
      assetCode: 'ECO',
      distributorPublicKey: distributor.publicKey(),
      amount: '500',
    });

    const tx = mockSubmitTransaction.mock.calls[0][0] as Transaction;
    expect(tx.operations).toHaveLength(2);
    expect(tx.operations[0]).toMatchObject({
      type: 'setOptions',
      homeDomain: 'cooplumen.org',
    });
    expect(tx.operations[1].type).toBe('payment');
  });

  it('includes a setOptions home_domain operation in buildUnsignedIssueAsset', async () => {
    process.env.STELLAR_HOME_DOMAIN = 'tokens.cooplumen.org';

    const xdr = await buildUnsignedIssueAsset({
      issuerPublicKey: issuer.publicKey(),
      assetCode: 'SOLR',
      distributorPublicKey: distributor.publicKey(),
      amount: '100',
    });

    const tx = TransactionBuilder.fromXDR(xdr, Networks.TESTNET) as Transaction;
    expect(tx.operations).toHaveLength(2);
    expect(tx.operations[0].type).toBe('setOptions');
    expect((tx.operations[0] as Operation.SetOptions).homeDomain).toBe('tokens.cooplumen.org');
    expect(tx.operations[1].type).toBe('payment');
  });

  it('omits setOptions when no home_domain is configured', async () => {
    const xdr = await buildUnsignedIssueAsset({
      issuerPublicKey: issuer.publicKey(),
      assetCode: 'SOLR',
      distributorPublicKey: distributor.publicKey(),
      amount: '100',
    });

    const tx = TransactionBuilder.fromXDR(xdr, Networks.TESTNET) as Transaction;
    expect(tx.operations).toHaveLength(1);
    expect(tx.operations[0].type).toBe('payment');
  });

  it('builds a standalone setOptions XDR for already-issued tokens', async () => {
    const { xdr, homeDomain } = await buildUnsignedSetHomeDomain({
      issuerPublicKey: issuer.publicKey(),
      homeDomain: 'coop.example.org',
    });

    expect(homeDomain).toBe('coop.example.org');
    const tx = TransactionBuilder.fromXDR(xdr, Networks.TESTNET) as Transaction;
    expect(tx.operations).toHaveLength(1);
    expect(tx.operations[0].type).toBe('setOptions');
    expect((tx.operations[0] as Operation.SetOptions).homeDomain).toBe('coop.example.org');
  });

  it('rejects missing or invalid home_domain values', async () => {
    expect(() => resolveHomeDomain('https://cooplumen.org')).toThrow(/hostname/i);
    expect(() => resolveHomeDomain('a'.repeat(33))).toThrow(/32/);
    await expect(
      buildUnsignedSetHomeDomain({ issuerPublicKey: issuer.publicKey() })
    ).rejects.toThrow(/required/i);
  });
});
