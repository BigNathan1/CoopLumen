import { Keypair, TransactionBuilder, type xdr } from '@stellar/stellar-sdk';

/**
 * Signature checks for multisig treasury requests.
 *
 * A request stores one transaction envelope that every co-signer signs in
 * turn. These helpers make sure an approval is a real signature, by the
 * approving member, over that exact transaction: never a different
 * transaction swapped in under the same request.
 */

type ParsedTransaction = ReturnType<typeof TransactionBuilder.fromXDR>;

export class MultisigSignatureError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MultisigSignatureError';
  }
}

function parse(envelopeXdr: string, networkPassphrase: string): ParsedTransaction {
  try {
    return TransactionBuilder.fromXDR(envelopeXdr, networkPassphrase);
  } catch {
    throw new MultisigSignatureError('transaction XDR is not a valid transaction envelope');
  }
}

/** Hex hash of the transaction (what signers sign and what Horizon reports). */
export function transactionHash(envelopeXdr: string, networkPassphrase: string): string {
  return parse(envelopeXdr, networkPassphrase).hash().toString('hex');
}

/**
 * Returns the signature in `envelopeXdr` that `signerAddress` made over the
 * envelope's transaction, or null when there is none.
 */
export function findSignatureBy(
  envelopeXdr: string,
  networkPassphrase: string,
  signerAddress: string
): xdr.DecoratedSignature | null {
  const tx = parse(envelopeXdr, networkPassphrase);
  let keypair: Keypair;
  try {
    keypair = Keypair.fromPublicKey(signerAddress);
  } catch {
    return null;
  }
  const hash = tx.hash();
  const hint = keypair.signatureHint();
  for (const sig of tx.signatures) {
    if (!sig.hint().equals(hint)) continue;
    if (keypair.verify(hash, sig.signature())) return sig;
  }
  return null;
}

/**
 * Takes the approver's signature from `signedXdr` and adds it to the stored
 * envelope, after checking both envelopes carry the same transaction.
 *
 * Only the approver's own verified signature is copied across, so a caller
 * cannot smuggle extra or forged signatures into the stored envelope.
 *
 * @returns the updated stored envelope XDR
 * @throws MultisigSignatureError when the transaction differs or the
 *   approver's signature is missing or invalid
 */
export function addApproverSignature(
  storedXdr: string,
  signedXdr: string,
  networkPassphrase: string,
  approverAddress: string
): string {
  const stored = parse(storedXdr, networkPassphrase);
  const storedHash = stored.hash().toString('hex');
  if (transactionHash(signedXdr, networkPassphrase) !== storedHash) {
    throw new MultisigSignatureError(
      'signed_xdr is for a different transaction than the one in this request'
    );
  }

  const signature = findSignatureBy(signedXdr, networkPassphrase, approverAddress);
  if (!signature) {
    throw new MultisigSignatureError(
      'signed_xdr does not contain a valid signature from the approving account'
    );
  }

  const alreadyPresent = stored.signatures.some((s) => s.signature().equals(signature.signature()));
  if (!alreadyPresent) stored.addDecoratedSignature(signature);
  return stored.toEnvelope().toXDR('base64');
}
