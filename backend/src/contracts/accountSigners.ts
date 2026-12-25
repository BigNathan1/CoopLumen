import {
  Horizon,
  Keypair,
  Networks,
  Operation,
  StrKey,
  TransactionBuilder,
  BASE_FEE,
} from '@stellar/stellar-sdk';

export interface SignerSpec {
  publicKey: string;
  weight: number; // 1–255
}

export interface ThresholdSpec {
  low?: number;
  med?: number;
  high?: number;
}

export interface AccountSignerSnapshot {
  masterPublicKey: string;
  signers: Array<{ key: string; weight: number; type?: string }>;
  thresholds: { low: number; med: number; high: number };
}

export interface SignerUpdateChange {
  addSigners?: SignerSpec[];
  removeSigners?: string[];
  masterWeight?: number;
  thresholds?: ThresholdSpec;
}

export interface SignerChangeEvaluation {
  totalWeight: number;
  effectiveSigners: SignerSpec[];
  thresholds: { low: number; med: number; high: number };
  isMultisig: boolean;
}

/**
 * Pure lock-out check for a proposed signer/threshold change against the
 * account's current on-chain signer list and thresholds.
 *
 * Rejects any change that would leave zero total signing weight or raise any
 * threshold above the sum of remaining signer weights (which would permanently
 * lock the treasury account).
 */
export function validateSignerChangeLockout(
  current: AccountSignerSnapshot,
  change: SignerUpdateChange
): SignerChangeEvaluation {
  const weights = new Map<string, number>();
  for (const s of current.signers) {
    if (s.weight > 0) weights.set(s.key, s.weight);
  }

  const currentPositiveSigners = [...weights.values()].filter((w) => w > 0);
  const currentMasterWeight = weights.get(current.masterPublicKey) ?? 0;
  const isMultisig =
    currentPositiveSigners.length > 1 || current.thresholds.high > currentMasterWeight;

  for (const key of change.removeSigners ?? []) {
    if (!StrKey.isValidEd25519PublicKey(key)) {
      throw new StellarMultisigError('INVALID_SIGNER_KEY', `Invalid Ed25519 public key: ${key}`);
    }
    if (key === current.masterPublicKey) {
      throw new StellarMultisigError(
        'CANNOT_REMOVE_MASTER',
        'Cannot remove the master account key; adjust masterWeight instead.'
      );
    }
    weights.delete(key);
  }

  for (const signer of change.addSigners ?? []) {
    if (!StrKey.isValidEd25519PublicKey(signer.publicKey)) {
      throw new StellarMultisigError(
        'INVALID_SIGNER_KEY',
        `Invalid Ed25519 public key: ${signer.publicKey}`
      );
    }
    if (!Number.isInteger(signer.weight) || signer.weight < 1 || signer.weight > 255) {
      throw new StellarMultisigError(
        'INVALID_SIGNER_WEIGHT',
        'Signer weight must be an integer between 1 and 255.'
      );
    }
    weights.set(signer.publicKey, signer.weight);
  }

  if (change.masterWeight !== undefined) {
    if (
      !Number.isInteger(change.masterWeight) ||
      change.masterWeight < 0 ||
      change.masterWeight > 255
    ) {
      throw new StellarMultisigError(
        'INVALID_MASTER_WEIGHT',
        'Master weight must be an integer between 0 and 255.'
      );
    }
    if (change.masterWeight === 0) weights.delete(current.masterPublicKey);
    else weights.set(current.masterPublicKey, change.masterWeight);
  }

  const nextThresholds = {
    low: change.thresholds?.low ?? current.thresholds.low,
    med: change.thresholds?.med ?? current.thresholds.med,
    high: change.thresholds?.high ?? current.thresholds.high,
  };

  for (const [level, value] of Object.entries(nextThresholds)) {
    if (!Number.isInteger(value) || value < 0 || value > 255) {
      throw new StellarMultisigError(
        'INVALID_THRESHOLDS',
        `Threshold "${level}" must be an integer between 0 and 255.`
      );
    }
  }

  const effectiveSigners = [...weights.entries()]
    .filter(([, weight]) => weight > 0)
    .map(([publicKey, weight]) => ({ publicKey, weight }));
  const totalWeight = effectiveSigners.reduce((sum, s) => sum + s.weight, 0);

  if (totalWeight === 0) {
    throw new StellarMultisigError(
      'LOCKOUT_RISK',
      'This change would leave the account with zero signing weight and permanently lock it.'
    );
  }

  if (
    nextThresholds.high > totalWeight ||
    nextThresholds.med > totalWeight ||
    nextThresholds.low > totalWeight
  ) {
    throw new StellarMultisigError(
      'LOCKOUT_RISK',
      `Thresholds (${nextThresholds.low}/${nextThresholds.med}/${nextThresholds.high}) exceed total signer weight (${totalWeight}) and would lock the account.`
    );
  }

  return { totalWeight, effectiveSigners, thresholds: nextThresholds, isMultisig };
}

export interface BuildSignerUpdateResult {
  xdr: string;
  requiresMultisig: boolean;
  currentThresholds: { low: number; med: number; high: number };
  nextThresholds: { low: number; med: number; high: number };
  totalWeight: number;
  currentSigners: Array<{ key: string; weight: number; type?: string }>;
}

/**
 * Loads the treasury account from Horizon, runs the lock-out check, and builds
 * an unsigned transaction applying signer and threshold updates via `setOptions`.
 */
export async function buildSignerUpdateTransaction(
  accountPublicKey: string,
  change: SignerUpdateChange,
  options: { server: Horizon.Server; networkPassphrase?: string }
): Promise<BuildSignerUpdateResult> {
  if (!StrKey.isValidEd25519PublicKey(accountPublicKey)) {
    throw new StellarMultisigError(
      'INVALID_SIGNER_KEY',
      `Invalid Ed25519 public key: ${accountPublicKey}`
    );
  }

  const networkPassphrase = options.networkPassphrase ?? Networks.TESTNET;

  try {
    const account = await options.server.loadAccount(accountPublicKey);
    const currentThresholds = {
      low: account.thresholds.low_threshold,
      med: account.thresholds.med_threshold,
      high: account.thresholds.high_threshold,
    };
    const currentSigners = account.signers.map((s) => ({
      key: s.key,
      weight: s.weight,
      type: s.type,
    }));

    const evaluation = validateSignerChangeLockout(
      {
        masterPublicKey: accountPublicKey,
        signers: currentSigners,
        thresholds: currentThresholds,
      },
      change
    );

    const builder = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase });

    for (const signer of change.addSigners ?? []) {
      builder.addOperation(
        Operation.setOptions({
          signer: { ed25519PublicKey: signer.publicKey, weight: signer.weight },
        })
      );
    }

    for (const key of change.removeSigners ?? []) {
      builder.addOperation(
        Operation.setOptions({
          signer: { ed25519PublicKey: key, weight: 0 },
        })
      );
    }

    if (change.thresholds || change.masterWeight !== undefined) {
      builder.addOperation(
        Operation.setOptions({
          masterWeight: change.masterWeight,
          lowThreshold: change.thresholds?.low,
          medThreshold: change.thresholds?.med,
          highThreshold: change.thresholds?.high,
        })
      );
    }

    const tx = builder.setTimeout(60).build();
    return {
      xdr: tx.toXDR(),
      requiresMultisig: evaluation.isMultisig,
      currentThresholds,
      nextThresholds: evaluation.thresholds,
      totalWeight: evaluation.totalWeight,
      currentSigners,
    };
  } catch (err) {
    if (err instanceof StellarMultisigError) throw err;
    throw mapHorizonMultisigError(err);
  }
}

export interface SetAccountSignersOptions {
  server: Horizon.Server;
  networkPassphrase?: string;
  thresholds?: { low: number; med: number; high: number };
  masterWeight?: number;
}

export class StellarMultisigError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly cause?: unknown
  ) {
    super(message);
    this.name = 'StellarMultisigError';
  }
}

/** The parts of a Horizon submission error this module reads. */
interface HorizonErrorShape {
  response?: {
    status?: number;
    data?: { extras?: { result_codes?: { transaction?: string; operations?: string[] } } };
  };
}

export function mapHorizonMultisigError(err: unknown): StellarMultisigError {
  const response = (err as HorizonErrorShape | null)?.response;
  const resultCodes = response?.data?.extras?.result_codes;
  const opCodes: string[] = resultCodes?.operations ?? [];
  const txCode: string | undefined = resultCodes?.transaction;

  if (opCodes.includes('op_too_many_subentries')) {
    return new StellarMultisigError(
      'TOO_MANY_SIGNERS',
      'Account has reached the maximum number of Stellar signers/subentries.',
      err
    );
  }
  if (opCodes.includes('op_bad_threshold') || opCodes.includes('op_threshold_out_of_range')) {
    return new StellarMultisigError(
      'INVALID_THRESHOLDS',
      'Threshold values are out of range (0–255) or exceed total signer weight.',
      err
    );
  }
  if (txCode === 'tx_bad_auth') {
    return new StellarMultisigError(
      'INSUFFICIENT_SIGNATURE',
      'Transaction lacks sufficient signer weight to modify account signers.',
      err
    );
  }
  if (txCode === 'tx_insufficient_balance') {
    return new StellarMultisigError(
      'INSUFFICIENT_RESERVE',
      'Treasury account lacks enough XLM reserve to add new signers.',
      err
    );
  }
  if (response?.status === 404) {
    return new StellarMultisigError(
      'ACCOUNT_NOT_FOUND',
      'Treasury Stellar account does not exist on the configured network.',
      err
    );
  }
  return new StellarMultisigError(
    'STELLAR_SUBMIT_FAILED',
    err instanceof Error ? err.message : 'Failed to update Stellar account signers.',
    err
  );
}

export async function setAccountSigners(
  accountKeypair: Keypair,
  signers: SignerSpec[],
  options: SetAccountSignersOptions
): Promise<{ hash: string; ledger: number }> {
  if (!signers.length) {
    throw new StellarMultisigError('INVALID_SIGNERS', 'At least one signer must be provided.');
  }

  for (const s of signers) {
    if (!StrKey.isValidEd25519PublicKey(s.publicKey)) {
      throw new StellarMultisigError(
        'INVALID_SIGNER_KEY',
        `Invalid Ed25519 public key: ${s.publicKey}`
      );
    }
    if (!Number.isInteger(s.weight) || s.weight < 1 || s.weight > 255) {
      throw new StellarMultisigError(
        'INVALID_SIGNER_WEIGHT',
        `Signer weight must be an integer between 1 and 255.`
      );
    }
  }

  const networkPassphrase = options.networkPassphrase ?? Networks.TESTNET;

  try {
    const account = await options.server.loadAccount(accountKeypair.publicKey());
    const builder = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase });

    for (const signer of signers) {
      builder.addOperation(
        Operation.setOptions({
          signer: { ed25519PublicKey: signer.publicKey, weight: signer.weight },
        })
      );
    }

    if (options.thresholds || options.masterWeight !== undefined) {
      builder.addOperation(
        Operation.setOptions({
          masterWeight: options.masterWeight,
          lowThreshold: options.thresholds?.low,
          medThreshold: options.thresholds?.med,
          highThreshold: options.thresholds?.high,
        })
      );
    }

    const tx = builder.setTimeout(60).build();
    tx.sign(accountKeypair);

    const submitted = await options.server.submitTransaction(tx);
    return { hash: submitted.hash, ledger: submitted.ledger };
  } catch (err) {
    if (err instanceof StellarMultisigError) throw err;
    throw mapHorizonMultisigError(err);
  }
}

export async function removeAccountSigner(
  accountKeypair: Keypair,
  signerPublicKey: string,
  options: { server: Horizon.Server; networkPassphrase?: string }
): Promise<{ hash: string; ledger: number }> {
  if (!StrKey.isValidEd25519PublicKey(signerPublicKey)) {
    throw new StellarMultisigError(
      'INVALID_SIGNER_KEY',
      `Invalid Ed25519 public key: ${signerPublicKey}`
    );
  }
  if (signerPublicKey === accountKeypair.publicKey()) {
    throw new StellarMultisigError(
      'CANNOT_REMOVE_MASTER',
      'Cannot remove the master account key via removeAccountSigner; adjust masterWeight instead.'
    );
  }

  const networkPassphrase = options.networkPassphrase ?? Networks.TESTNET;

  try {
    const account = await options.server.loadAccount(accountKeypair.publicKey());
    const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase })
      .addOperation(
        Operation.setOptions({
          signer: { ed25519PublicKey: signerPublicKey, weight: 0 },
        })
      )
      .setTimeout(60)
      .build();

    tx.sign(accountKeypair);
    const submitted = await options.server.submitTransaction(tx);
    return { hash: submitted.hash, ledger: submitted.ledger };
  } catch (err) {
    if (err instanceof StellarMultisigError) throw err;
    throw mapHorizonMultisigError(err);
  }
}
