import {
  Account,
  Asset,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
} from '@stellar/stellar-sdk';
import {
  MultisigSignatureError,
  addApproverSignature,
  findSignatureBy,
  transactionHash,
} from '../multisigSignatures';

const NETWORK = Networks.TESTNET;

const treasury = Keypair.random();
const signerA = Keypair.random();
const signerB = Keypair.random();
const outsider = Keypair.random();

function buildPayment(amount = '10'): string {
  return new TransactionBuilder(new Account(treasury.publicKey(), '100'), {
    fee: '100',
    networkPassphrase: NETWORK,
  })
    .addOperation(
      Operation.payment({ destination: outsider.publicKey(), asset: Asset.native(), amount })
    )
    .setTimeout(0)
    .build()
    .toXDR();
}

function signedBy(envelopeXdr: string, ...signers: Keypair[]): string {
  const tx = TransactionBuilder.fromXDR(envelopeXdr, NETWORK);
  signers.forEach((kp) => tx.sign(kp));
  return tx.toXDR();
}

function signatureCount(envelopeXdr: string): number {
  return TransactionBuilder.fromXDR(envelopeXdr, NETWORK).signatures.length;
}

describe('multisigSignatures', () => {
  const stored = buildPayment();

  it('hashes the transaction the same way however it is signed', () => {
    expect(transactionHash(signedBy(stored, signerA), NETWORK)).toBe(
      transactionHash(stored, NETWORK)
    );
  });

  it('rejects XDR that is not a transaction envelope', () => {
    expect(() => transactionHash('not-xdr', NETWORK)).toThrow(MultisigSignatureError);
  });

  it('finds a valid signature by the given account only', () => {
    const signed = signedBy(stored, signerA);
    expect(findSignatureBy(signed, NETWORK, signerA.publicKey())).not.toBeNull();
    expect(findSignatureBy(signed, NETWORK, signerB.publicKey())).toBeNull();
    expect(findSignatureBy(signed, NETWORK, 'not-a-key')).toBeNull();
  });

  it('adds the approver signature to the stored envelope', () => {
    const merged = addApproverSignature(
      stored,
      signedBy(stored, signerA),
      NETWORK,
      signerA.publicKey()
    );
    expect(signatureCount(merged)).toBe(1);
    expect(findSignatureBy(merged, NETWORK, signerA.publicKey())).not.toBeNull();
    expect(transactionHash(merged, NETWORK)).toBe(transactionHash(stored, NETWORK));
  });

  it('accumulates signatures from successive approvers', () => {
    const afterA = addApproverSignature(
      stored,
      signedBy(stored, signerA),
      NETWORK,
      signerA.publicKey()
    );
    const afterB = addApproverSignature(
      afterA,
      signedBy(afterA, signerB),
      NETWORK,
      signerB.publicKey()
    );
    expect(signatureCount(afterB)).toBe(2);
    expect(findSignatureBy(afterB, NETWORK, signerA.publicKey())).not.toBeNull();
    expect(findSignatureBy(afterB, NETWORK, signerB.publicKey())).not.toBeNull();
  });

  it('does not add the same signature twice', () => {
    const signed = signedBy(stored, signerA);
    const once = addApproverSignature(stored, signed, NETWORK, signerA.publicKey());
    const twice = addApproverSignature(once, signed, NETWORK, signerA.publicKey());
    expect(signatureCount(twice)).toBe(1);
  });

  it('rejects a different transaction swapped in by the approver', () => {
    const swapped = signedBy(buildPayment('9999'), signerA);
    expect(() => addApproverSignature(stored, swapped, NETWORK, signerA.publicKey())).toThrow(
      /different transaction/
    );
  });

  it('rejects an envelope without the approver signature', () => {
    expect(() =>
      addApproverSignature(stored, signedBy(stored, signerB), NETWORK, signerA.publicKey())
    ).toThrow(/valid signature from the approving account/);
  });

  it('only copies the approver signature, not extra ones smuggled alongside it', () => {
    const merged = addApproverSignature(
      stored,
      signedBy(stored, signerA, outsider),
      NETWORK,
      signerA.publicKey()
    );
    expect(signatureCount(merged)).toBe(1);
    expect(findSignatureBy(merged, NETWORK, outsider.publicKey())).toBeNull();
  });

  it('rejects a signature made for another network', () => {
    const otherNetwork = TransactionBuilder.fromXDR(stored, Networks.PUBLIC);
    otherNetwork.sign(signerA);
    expect(() =>
      addApproverSignature(stored, otherNetwork.toXDR(), NETWORK, signerA.publicKey())
    ).toThrow(MultisigSignatureError);
  });
});
