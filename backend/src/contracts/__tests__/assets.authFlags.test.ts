import {
  Account,
  AuthClawbackEnabledFlag,
  AuthRequiredFlag,
  AuthRevocableFlag,
  Keypair,
  Networks,
  Operation,
  Transaction,
  TransactionBuilder,
} from '@stellar/stellar-sdk';
import { buildUnsignedIssueAsset, issueAsset } from '../assets';
import { buildUnsignedSetTrustlineFlags } from '../trustlines';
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

describe('AUTH_REQUIRED / AUTH_REVOCABLE issuance and trustline approvals', () => {
  const issuer = Keypair.random();
  const distributor = Keypair.random();
  const member = Keypair.random();

  beforeEach(() => {
    mockLoadAccount.mockReset();
    mockSubmitTransaction.mockReset();
    mockLoadAccount.mockImplementation((pk: string) => Promise.resolve(new Account(pk, '1')));
    mockSubmitTransaction.mockResolvedValue({ hash: 'auth-issue-hash', ledger: 10 });
  });

  it('sets AUTH_REQUIRED and AUTH_REVOCABLE via setOptions in issueAsset', async () => {
    await issueAsset({
      issuerSecret: issuer.secret(),
      assetCode: 'COOP',
      distributorPublicKey: distributor.publicKey(),
      amount: '100',
      authRequired: true,
      authRevocable: true,
    });

    const tx = mockSubmitTransaction.mock.calls[0][0] as Transaction;
    expect(tx.operations).toHaveLength(2);
    expect(tx.operations[0].type).toBe('setOptions');
    expect((tx.operations[0] as Operation.SetOptions).setFlags).toBe(
      AuthRequiredFlag | AuthRevocableFlag
    );
    expect(tx.operations[1].type).toBe('payment');
  });

  it('sets only AUTH_REQUIRED in buildUnsignedIssueAsset when requested', async () => {
    const xdr = await buildUnsignedIssueAsset({
      issuerPublicKey: issuer.publicKey(),
      assetCode: 'COOP',
      distributorPublicKey: distributor.publicKey(),
      amount: '100',
      authRequired: true,
    });

    const tx = TransactionBuilder.fromXDR(xdr, Networks.TESTNET) as Transaction;
    expect(tx.operations).toHaveLength(2);
    expect((tx.operations[0] as Operation.SetOptions).setFlags).toBe(AuthRequiredFlag);
  });

  it('combines AUTH_REQUIRED with clawback in one setOptions operation', async () => {
    const xdr = await buildUnsignedIssueAsset({
      issuerPublicKey: issuer.publicKey(),
      assetCode: 'COOP',
      distributorPublicKey: distributor.publicKey(),
      amount: '100',
      authRequired: true,
      clawbackEnabled: true,
    });

    const tx = TransactionBuilder.fromXDR(xdr, Networks.TESTNET) as Transaction;
    const setOptions = tx.operations.filter((op) => op.type === 'setOptions');
    expect(setOptions).toHaveLength(1);
    expect((setOptions[0] as Operation.SetOptions).setFlags).toBe(
      AuthRequiredFlag | AuthRevocableFlag | AuthClawbackEnabledFlag
    );
  });

  it('omits setOptions when no authorization flags are requested', async () => {
    const xdr = await buildUnsignedIssueAsset({
      issuerPublicKey: issuer.publicKey(),
      assetCode: 'COOP',
      distributorPublicKey: distributor.publicKey(),
      amount: '100',
    });

    const tx = TransactionBuilder.fromXDR(xdr, Networks.TESTNET) as Transaction;
    expect(tx.operations).toHaveLength(1);
    expect(tx.operations[0].type).toBe('payment');
  });

  it('builds an unsigned setTrustLineFlags operation authorizing a member trustline', async () => {
    const xdr = await buildUnsignedSetTrustlineFlags({
      issuerPublicKey: issuer.publicKey(),
      trustorPublicKey: member.publicKey(),
      assetCode: 'COOP',
      flags: { authorized: true },
    });

    const tx = TransactionBuilder.fromXDR(xdr, Networks.TESTNET) as Transaction;
    expect(tx.operations).toHaveLength(1);
    expect(tx.operations[0].type).toBe('setTrustLineFlags');
    const op = tx.operations[0] as Operation.SetTrustLineFlags;
    expect(op.trustor).toBe(member.publicKey());
    expect(op.flags.authorized).toBe(true);
  });
});
