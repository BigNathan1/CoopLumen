import { createHash, createPublicKey, verify } from 'node:crypto';

/**
 * The parts of a Stellar transaction the suite needs, with no dependencies:
 * building a payment, signing it as a wallet would, and checking who signed.
 *
 * An envelope is the transaction (tagged with its type) followed by a list of
 * signatures. Signers sign `sha256(sha256(passphrase) + tagged transaction)`.
 */

export const TESTNET_PASSPHRASE = 'Test SDF Network ; September 2015';

const ENVELOPE_TYPE_TX = 2;
const OPERATION_PAYMENT = 1;
const BASE_FEE = 100;
const STROOPS_PER_XLM = 10_000_000n;

const SIGNATURE_BYTES = 64;
/** Key hint, length prefix, signature. */
const DECORATED_SIGNATURE_BYTES = 4 + 4 + SIGNATURE_BYTES;
const MAX_SIGNATURES = 20;

/** DER prefix that wraps a raw 32-byte Ed25519 public key as SPKI. */
const SPKI_ED25519_PREFIX_HEX = '302a300506032b6570032100';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** The raw public key inside a `G...` address (version byte, key, checksum). */
function publicKeyBytes(address: string): Buffer {
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of address) {
    value = ((value << 5) | BASE32_ALPHABET.indexOf(char)) & 0xfff;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((value >>> bits) & 0xff);
    }
  }
  return Buffer.from(bytes.slice(1, 33));
}

function int32(value: number): Buffer {
  const buffer = Buffer.alloc(4);
  buffer.writeInt32BE(value);
  return buffer;
}

function int64(value: bigint): Buffer {
  const buffer = Buffer.alloc(8);
  buffer.writeBigInt64BE(value);
  return buffer;
}

/** An Ed25519 account: its key type (0), then the key. */
function account(address: string): Buffer {
  return Buffer.concat([int32(0), publicKeyBytes(address)]);
}

export interface PaymentParams {
  source: string;
  destination: string;
  /** Whole XLM. */
  amount: number;
  /** The source account's current sequence number. */
  sequence: string;
}

/** Builds an unsigned envelope holding one XLM payment. */
export function buildPaymentEnvelope(params: PaymentParams): string {
  return Buffer.concat([
    int32(ENVELOPE_TYPE_TX),
    account(params.source),
    int32(BASE_FEE),
    int64(BigInt(params.sequence) + 1n),
    int32(0), // no preconditions
    int32(0), // no memo
    int32(1), // one operation
    int32(0), // sent from the transaction's source account
    int32(OPERATION_PAYMENT),
    account(params.destination),
    int32(0), // native asset
    int64(BigInt(params.amount) * STROOPS_PER_XLM),
    int32(0), // no extension
    int32(0), // no signatures yet
  ]).toString('base64');
}

/** Splits an envelope into its tagged transaction and its signatures. */
function splitEnvelope(envelope: string): { transaction: Buffer; signatures: Buffer[] } {
  const bytes = Buffer.from(envelope, 'base64');

  // The signature list is last and its entries have a fixed size, so its start
  // is the one place where the count matches the bytes that follow it.
  for (let count = 0; count <= MAX_SIGNATURES; count += 1) {
    const start = bytes.length - 4 - count * DECORATED_SIGNATURE_BYTES;
    if (start < 0) break;
    if (bytes.readInt32BE(start) !== count) continue;

    const signatures = Array.from({ length: count }, (_, i) => {
      const offset = start + 4 + i * DECORATED_SIGNATURE_BYTES;
      return bytes.subarray(offset, offset + DECORATED_SIGNATURE_BYTES);
    });
    if (signatures.every((signature) => signature.readInt32BE(4) === SIGNATURE_BYTES)) {
      return { transaction: bytes.subarray(0, start), signatures };
    }
  }

  throw new Error('Not a transaction envelope the E2E suite can read');
}

function signatureHash(transaction: Buffer): Buffer {
  const networkId = createHash('sha256').update(TESTNET_PASSPHRASE).digest();
  return createHash('sha256').update(networkId).update(transaction).digest();
}

/** Adds `address`'s signature to an envelope, keeping the ones already there. */
export function signEnvelope(
  envelope: string,
  address: string,
  sign: (hash: Buffer) => Buffer
): string {
  const { transaction, signatures } = splitEnvelope(envelope);
  const signature = Buffer.concat([
    publicKeyBytes(address).subarray(-4),
    int32(SIGNATURE_BYTES),
    sign(signatureHash(transaction)),
  ]);
  return Buffer.concat([
    transaction,
    int32(signatures.length + 1),
    ...signatures,
    signature,
  ]).toString('base64');
}

/** True when both envelopes carry the same transaction, whoever signed them. */
export function isSameTransaction(a: string, b: string): boolean {
  return splitEnvelope(a).transaction.equals(splitEnvelope(b).transaction);
}

/** The addresses, out of `candidates`, with a valid signature on the envelope. */
export function signersOf(envelope: string, candidates: string[]): string[] {
  const { transaction, signatures } = splitEnvelope(envelope);
  const hash = signatureHash(transaction);
  return candidates.filter((address) => {
    const key = createPublicKey({
      key: Buffer.concat([Buffer.from(SPKI_ED25519_PREFIX_HEX, 'hex'), publicKeyBytes(address)]),
      format: 'der',
      type: 'spki',
    });
    return signatures.some((signature) => verify(null, hash, key, signature.subarray(8)));
  });
}
