import { Keypair, Networks, Transaction, TransactionBuilder } from '@stellar/stellar-sdk';
import {
  buildSignerUpdateTransaction,
  validateSignerChangeLockout,
  StellarMultisigError,
} from '../accountSigners';

describe('validateSignerChangeLockout', () => {
  const master = Keypair.random().publicKey();
  const signerA = Keypair.random().publicKey();
  const signerB = Keypair.random().publicKey();

  const singleSigAccount = {
    masterPublicKey: master,
    signers: [{ key: master, weight: 1, type: 'ed25519_public_key' }],
    thresholds: { low: 0, med: 0, high: 0 },
  };

  const multiSigAccount = {
    masterPublicKey: master,
    signers: [
      { key: master, weight: 1, type: 'ed25519_public_key' },
      { key: signerA, weight: 1, type: 'ed25519_public_key' },
      { key: signerB, weight: 1, type: 'ed25519_public_key' },
    ],
    thresholds: { low: 1, med: 2, high: 2 },
  };

  it('allows adding a signer and raising thresholds within total weight', () => {
    const result = validateSignerChangeLockout(singleSigAccount, {
      addSigners: [{ publicKey: signerA, weight: 1 }],
      thresholds: { low: 1, med: 2, high: 2 },
    });

    expect(result.isMultisig).toBe(false);
    expect(result.totalWeight).toBe(2);
    expect(result.thresholds).toEqual({ low: 1, med: 2, high: 2 });
  });

  it('flags already-multisig accounts as requiring multisig approval', () => {
    const result = validateSignerChangeLockout(multiSigAccount, {
      removeSigners: [signerB],
    });

    expect(result.isMultisig).toBe(true);
    expect(result.totalWeight).toBe(2);
  });

  it('rejects setting thresholds higher than total signer weight', () => {
    expect(() =>
      validateSignerChangeLockout(singleSigAccount, {
        thresholds: { low: 1, med: 2, high: 3 },
      })
    ).toThrow(StellarMultisigError);
  });

  it('rejects reducing total weight below existing high threshold', () => {
    expect(() =>
      validateSignerChangeLockout(
        {
          ...multiSigAccount,
          signers: [
            { key: master, weight: 1 },
            { key: signerA, weight: 1 },
          ],
        },
        { removeSigners: [signerA] }
      )
    ).toThrow(/lock the account/i);
  });

  it('rejects zeroing master weight when no other signers remain', () => {
    expect(() =>
      validateSignerChangeLockout(singleSigAccount, {
        masterWeight: 0,
      })
    ).toThrow(/zero signing weight/i);
  });

  it('rejects removing the master key via removeSigners', () => {
    expect(() =>
      validateSignerChangeLockout(singleSigAccount, {
        removeSigners: [master],
      })
    ).toThrow(/master account key/i);
  });
});

describe('buildSignerUpdateTransaction', () => {
  it('builds an unsigned setOptions transaction with add/remove/threshold operations', async () => {
    const master = Keypair.random().publicKey();
    const signerA = Keypair.random().publicKey();
    const signerB = Keypair.random().publicKey();

    const server = {
      loadAccount: jest.fn().mockResolvedValue({
        accountId: () => master,
        sequenceNumber: () => '41',
        incrementSequenceNumber() {
          this.seq = '42';
        },
        signers: [
          { key: master, weight: 1, type: 'ed25519_public_key' },
          { key: signerA, weight: 1, type: 'ed25519_public_key' },
        ],
        thresholds: { low_threshold: 1, med_threshold: 2, high_threshold: 2 },
      }),
    };

    const result = await buildSignerUpdateTransaction(
      master,
      {
        addSigners: [{ publicKey: signerB, weight: 2 }],
        removeSigners: [signerA],
        thresholds: { low: 1, med: 2, high: 3 },
      },
      { server: server as never, networkPassphrase: Networks.TESTNET }
    );

    expect(result.requiresMultisig).toBe(true);
    expect(result.totalWeight).toBe(3);

    const tx = TransactionBuilder.fromXDR(result.xdr, Networks.TESTNET) as Transaction;
    expect(tx.signatures).toHaveLength(0);
    expect(tx.operations).toHaveLength(3);
    expect(tx.operations.every((op) => op.type === 'setOptions')).toBe(true);
  });
});
