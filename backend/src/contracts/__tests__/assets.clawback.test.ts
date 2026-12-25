import {
  Account,
  AuthClawbackEnabledFlag,
  AuthRevocableFlag,
  Keypair,
  Networks,
  Operation,
  Transaction,
} from '@stellar/stellar-sdk';
import {
  buildUnsignedClawbackRecovery,
  buildUnsignedIssueAsset,
  issueAsset,
  resolveClawbackSetFlags,
} from '../assets';
import { StellarService } from '../stellar';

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

const mockGetNetwork = StellarService.getNetwork as jest.Mock;
const mockLoadAccount = StellarService.loadAccount as jest.Mock;
const mockSubmitTransaction = StellarService.submitTransaction as jest.Mock;

const issuerKeypair = Keypair.random();
const distributorKeypair = Keypair.random();
const oldWalletKeypair = Keypair.random();
const newWalletKeypair = Keypair.random();

function accountWithFlags(publicKey: string, flags: { auth_clawback_enabled: boolean }) {
  const account = new Account(publicKey, '1');
  return Object.assign(account, {
    flags: {
      auth_required: false,
      auth_revocable: flags.auth_clawback_enabled,
      auth_immutable: false,
      auth_clawback_enabled: flags.auth_clawback_enabled,
    },
  });
}

describe('clawback helpers and builders', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    mockGetNetwork.mockReturnValue(Networks.TESTNET);
    mockLoadAccount.mockImplementation((publicKey: string) =>
      Promise.resolve(accountWithFlags(publicKey, { auth_clawback_enabled: true }))
    );
  });

  describe('resolveClawbackSetFlags', () => {
    it('returns undefined when omitted or false', () => {
      expect(resolveClawbackSetFlags(undefined)).toBeUndefined();
      expect(resolveClawbackSetFlags(false)).toBeUndefined();
    });

    it('returns AUTH_REVOCABLE | AUTH_CLAWBACK_ENABLED when true', () => {
      expect(resolveClawbackSetFlags(true)).toBe(AuthRevocableFlag | AuthClawbackEnabledFlag);
    });
  });

  describe('opt-in clawback at issuance', () => {
    it('prepends setOptions with clawback + revocable flags in buildUnsignedIssueAsset', async () => {
      const xdr = await buildUnsignedIssueAsset({
        issuerPublicKey: issuerKeypair.publicKey(),
        assetCode: 'ECO',
        distributorPublicKey: distributorKeypair.publicKey(),
        amount: '500',
        clawbackEnabled: true,
      });

      const tx = new Transaction(xdr, Networks.TESTNET);
      expect(tx.operations).toHaveLength(2);
      expect(tx.operations[0]).toMatchObject({
        type: 'setOptions',
        setFlags: AuthRevocableFlag | AuthClawbackEnabledFlag,
      });
      expect(tx.operations[1]).toMatchObject({
        type: 'payment',
        destination: distributorKeypair.publicKey(),
        amount: '500.0000000',
      });
      expect(tx.signatures).toHaveLength(0);
    });

    it('omits setOptions when clawbackEnabled is false', async () => {
      const xdr = await buildUnsignedIssueAsset({
        issuerPublicKey: issuerKeypair.publicKey(),
        assetCode: 'ECO',
        distributorPublicKey: distributorKeypair.publicKey(),
        amount: '500',
        clawbackEnabled: false,
      });

      const tx = new Transaction(xdr, Networks.TESTNET);
      expect(tx.operations).toHaveLength(1);
      expect(tx.operations[0]?.type).toBe('payment');
    });

    it('prepends setOptions with clawback + revocable flags in issueAsset', async () => {
      mockSubmitTransaction.mockResolvedValueOnce({ hash: 'tx-hash-1', ledger: 42 });

      const hash = await issueAsset({
        issuerSecret: issuerKeypair.secret(),
        assetCode: 'ECO',
        distributorPublicKey: distributorKeypair.publicKey(),
        amount: '250',
        clawbackEnabled: true,
      });

      expect(hash).toBe('tx-hash-1');
      expect(mockSubmitTransaction).toHaveBeenCalledTimes(1);
      const submittedTx = mockSubmitTransaction.mock.calls[0]?.[0] as Transaction;
      expect(submittedTx.operations).toHaveLength(2);
      expect(submittedTx.operations[0]).toMatchObject({
        type: 'setOptions',
        setFlags: AuthRevocableFlag | AuthClawbackEnabledFlag,
      });
      expect(submittedTx.operations[1]).toMatchObject({
        type: 'payment',
        destination: distributorKeypair.publicKey(),
        amount: '250.0000000',
      });
    });
  });

  describe('buildUnsignedClawbackRecovery', () => {
    it('builds an unsigned transaction with clawback followed by payment', async () => {
      const xdr = await buildUnsignedClawbackRecovery({
        issuerPublicKey: issuerKeypair.publicKey(),
        assetCode: 'ECO',
        fromPublicKey: oldWalletKeypair.publicKey(),
        toPublicKey: newWalletKeypair.publicKey(),
        amount: '75.5',
        memo: 'lost wallet recovery',
      });

      const tx = new Transaction(xdr, Networks.TESTNET);
      expect(tx.signatures).toHaveLength(0);
      expect(tx.memo.type).toBe('text');
      expect(tx.memo.value?.toString()).toBe('lost wallet recovery');
      expect(tx.operations).toHaveLength(2);

      const clawbackOp = tx.operations[0] as Operation.Clawback;
      const paymentOp = tx.operations[1] as Operation.Payment;

      expect(clawbackOp.type).toBe('clawback');
      expect(clawbackOp.from).toBe(oldWalletKeypair.publicKey());
      expect(clawbackOp.amount).toBe('75.5000000');
      expect(clawbackOp.asset.getCode()).toBe('ECO');
      expect(clawbackOp.asset.getIssuer()).toBe(issuerKeypair.publicKey());

      expect(paymentOp.type).toBe('payment');
      expect(paymentOp.destination).toBe(newWalletKeypair.publicKey());
      expect(paymentOp.amount).toBe('75.5000000');
      expect(paymentOp.asset.getCode()).toBe('ECO');
      expect(paymentOp.asset.getIssuer()).toBe(issuerKeypair.publicKey());
    });

    it('rejects with 409 when issuer lacks AUTH_CLAWBACK_ENABLED', async () => {
      mockLoadAccount.mockResolvedValueOnce(
        accountWithFlags(issuerKeypair.publicKey(), { auth_clawback_enabled: false })
      );

      await expect(
        buildUnsignedClawbackRecovery({
          issuerPublicKey: issuerKeypair.publicKey(),
          assetCode: 'ECO',
          fromPublicKey: oldWalletKeypair.publicKey(),
          toPublicKey: newWalletKeypair.publicKey(),
          amount: '10',
        })
      ).rejects.toMatchObject({
        status: 409,
        message: expect.stringContaining('AUTH_CLAWBACK_ENABLED'),
      });
    });

    it('rejects identical fromPublicKey and toPublicKey', async () => {
      await expect(
        buildUnsignedClawbackRecovery({
          issuerPublicKey: issuerKeypair.publicKey(),
          assetCode: 'ECO',
          fromPublicKey: oldWalletKeypair.publicKey(),
          toPublicKey: oldWalletKeypair.publicKey(),
          amount: '10',
        })
      ).rejects.toMatchObject({ status: 400 });
      expect(mockLoadAccount).not.toHaveBeenCalled();
    });

    it('rejects using the issuer account as fromPublicKey or toPublicKey', async () => {
      await expect(
        buildUnsignedClawbackRecovery({
          issuerPublicKey: issuerKeypair.publicKey(),
          assetCode: 'ECO',
          fromPublicKey: issuerKeypair.publicKey(),
          toPublicKey: newWalletKeypair.publicKey(),
          amount: '10',
        })
      ).rejects.toMatchObject({ status: 400 });

      await expect(
        buildUnsignedClawbackRecovery({
          issuerPublicKey: issuerKeypair.publicKey(),
          assetCode: 'ECO',
          fromPublicKey: oldWalletKeypair.publicKey(),
          toPublicKey: issuerKeypair.publicKey(),
          amount: '10',
        })
      ).rejects.toMatchObject({ status: 400 });
      expect(mockLoadAccount).not.toHaveBeenCalled();
    });
  });
});
