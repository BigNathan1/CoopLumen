import {
  BASE_FEE,
  FeeBumpTransaction,
  Keypair,
  Transaction,
  TransactionBuilder,
} from '@stellar/stellar-sdk';
import { db } from '../db';
import { submitFeeBumpTransaction } from '../contracts/feeBump';
import { StellarService } from '../contracts/stellar';
import { validateXdr } from '../contracts/xdrValidation';
import { logger } from '../utils/logger';

export const DEFAULT_ALLOWED_SPONSORED_OPERATIONS = [
  'changeTrust',
  'payment',
  'pathPaymentStrictSend',
  'pathPaymentStrictReceive',
  'claimClaimableBalance',
  'invokeHostFunction',
] as const;

export const DEFAULT_MAX_SPONSORED_FEE_STROOPS = 10_000;
export const DEFAULT_DAILY_SPONSORED_TX_CAP = 20;
export const DEFAULT_DAILY_SPONSORED_STROOPS_CAP = 50_000;

export interface FeeSponsorshipPolicy {
  allowedOperations: ReadonlySet<string>;
  maxFeeStroops: number;
  baseFeePerOpStroops: number;
  dailyTxCap: number;
  dailyStroopsCap: number;
}

export interface FeeSponsorSecretProvider {
  getSecret(communityId: string): Promise<string | null> | string | null;
}

export type FeeSponsorshipErrorCode =
  | 'INVALID_XDR'
  | 'ALREADY_FEE_BUMP'
  | 'SOURCE_MISMATCH'
  | 'MISSING_MEMBER_SIGNATURE'
  | 'DISALLOWED_OPERATION'
  | 'FEE_EXCEEDS_MAX'
  | 'COMMUNITY_NOT_FOUND'
  | 'NOT_COMMUNITY_MEMBER'
  | 'DAILY_CAP_EXCEEDED'
  | 'SPONSOR_NOT_CONFIGURED';

export class FeeSponsorshipError extends Error {
  constructor(
    readonly code: FeeSponsorshipErrorCode,
    message: string,
    readonly status: number
  ) {
    super(message);
    this.name = 'FeeSponsorshipError';
  }
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/**
 * Loads the fee-sponsorship policy from environment configuration, falling back
 * to conservative onboarding defaults when variables are unset.
 */
export function loadFeeSponsorshipPolicy(): FeeSponsorshipPolicy {
  const opsRaw = process.env.FEE_SPONSOR_ALLOWED_OPS;
  const opsList = opsRaw
    ? opsRaw
        .split(',')
        .map((op) => op.trim())
        .filter(Boolean)
    : [...DEFAULT_ALLOWED_SPONSORED_OPERATIONS];

  return {
    allowedOperations: new Set(opsList),
    maxFeeStroops: parsePositiveInt(
      process.env.FEE_SPONSOR_MAX_FEE_STROOPS,
      DEFAULT_MAX_SPONSORED_FEE_STROOPS
    ),
    baseFeePerOpStroops: parsePositiveInt(
      process.env.FEE_SPONSOR_BASE_FEE_STROOPS,
      Number.parseInt(BASE_FEE, 10)
    ),
    dailyTxCap: parsePositiveInt(
      process.env.FEE_SPONSOR_DAILY_TX_CAP,
      DEFAULT_DAILY_SPONSORED_TX_CAP
    ),
    dailyStroopsCap: parsePositiveInt(
      process.env.FEE_SPONSOR_DAILY_STROOPS_CAP,
      DEFAULT_DAILY_SPONSORED_STROOPS_CAP
    ),
  };
}

/**
 * Default secret provider backed by configuration environment variables.
 *
 * Looks up a community-specific sponsor key in `FEE_SPONSOR_COMMUNITY_SECRETS`
 * (JSON object mapping `communityId -> secret`) first, then falls back to the
 * shared `FEE_SPONSOR_SECRET`. Secrets are never logged or echoed in errors.
 */
export const envFeeSponsorSecretProvider: FeeSponsorSecretProvider = {
  getSecret(communityId: string): string | null {
    const mapRaw = process.env.FEE_SPONSOR_COMMUNITY_SECRETS;
    if (mapRaw && mapRaw.trim().length > 0) {
      try {
        const parsed = JSON.parse(mapRaw) as Record<string, unknown>;
        const candidate = parsed?.[communityId];
        if (typeof candidate === 'string' && candidate.trim().length > 0) {
          return candidate.trim();
        }
      } catch {
        logger.error('FEE_SPONSOR_COMMUNITY_SECRETS is not valid JSON');
      }
    }

    const fallback = process.env.FEE_SPONSOR_SECRET?.trim();
    return fallback && fallback.length > 0 ? fallback : null;
  },
};

export interface EvaluatedInnerTransaction {
  innerTxHash: string;
  innerSource: string;
  operationTypes: string[];
  operationCount: number;
  baseFeePerOpStroops: number;
  totalFeeStroops: number;
}

function hasValidMemberSignature(innerTx: Transaction, memberAddress: string): boolean {
  if (!innerTx.signatures || innerTx.signatures.length === 0) {
    return false;
  }

  let memberKeypair: Keypair;
  try {
    memberKeypair = Keypair.fromPublicKey(memberAddress);
  } catch {
    return false;
  }

  const txHash = innerTx.hash();
  return innerTx.signatures.some((decoratedSig) => {
    try {
      return memberKeypair.verify(txHash, decoratedSig.signature());
    } catch {
      return false;
    }
  });
}

/**
 * Offline policy evaluation of a member-submitted inner transaction envelope.
 */
export function evaluateInnerTransactionPolicy(params: {
  signedXdr: string;
  memberAddress: string;
  policy: FeeSponsorshipPolicy;
  networkPassphrase?: string;
}): EvaluatedInnerTransaction {
  const { signedXdr, memberAddress, policy } = params;
  const networkPassphrase = params.networkPassphrase ?? StellarService.getNetwork();
  const trimmed = signedXdr.trim();

  const structural = validateXdr(trimmed, { networkPassphrase });
  if (!structural.valid) {
    throw new FeeSponsorshipError(
      'INVALID_XDR',
      structural.error ?? 'Invalid transaction XDR',
      400
    );
  }

  const decoded = TransactionBuilder.fromXDR(trimmed, networkPassphrase);
  if (decoded instanceof FeeBumpTransaction) {
    throw new FeeSponsorshipError(
      'ALREADY_FEE_BUMP',
      'Inner transaction cannot already be a fee-bump envelope.',
      400
    );
  }

  if (decoded.source !== memberAddress) {
    throw new FeeSponsorshipError(
      'SOURCE_MISMATCH',
      'Inner transaction source account must match the authenticated member.',
      403
    );
  }

  for (const op of decoded.operations) {
    if (op.source && op.source !== memberAddress) {
      throw new FeeSponsorshipError(
        'SOURCE_MISMATCH',
        'Every operation in a sponsored transaction must use the authenticated member as source.',
        403
      );
    }
  }

  const operationTypes = decoded.operations.map((op) => op.type);
  const disallowed = operationTypes.filter((type) => !policy.allowedOperations.has(type));
  if (disallowed.length > 0) {
    throw new FeeSponsorshipError(
      'DISALLOWED_OPERATION',
      `Operation type "${disallowed[0]}" is not eligible for community fee sponsorship.`,
      403
    );
  }

  if (!hasValidMemberSignature(decoded, memberAddress)) {
    throw new FeeSponsorshipError(
      'MISSING_MEMBER_SIGNATURE',
      'Inner transaction must carry a valid signature from the authenticated member.',
      400
    );
  }

  const operationCount = decoded.operations.length;
  const innerFee = Number.parseInt(String(decoded.fee), 10);
  if (!Number.isFinite(innerFee) || innerFee < 0 || innerFee > policy.maxFeeStroops) {
    throw new FeeSponsorshipError(
      'FEE_EXCEEDS_MAX',
      `Inner transaction fee (${decoded.fee} stroops) exceeds the maximum sponsored fee of ${policy.maxFeeStroops} stroops.`,
      400
    );
  }

  // CAP-0015 requires outer fee-per-op >= inner fee-per-op and charges for (N + 1) operations.
  const minPerOpForInner = Math.ceil(innerFee / operationCount);
  const baseFeePerOpStroops = Math.max(policy.baseFeePerOpStroops, minPerOpForInner);
  const totalFeeStroops = baseFeePerOpStroops * (operationCount + 1);

  if (totalFeeStroops > policy.maxFeeStroops) {
    throw new FeeSponsorshipError(
      'FEE_EXCEEDS_MAX',
      `Required fee-bump fee (${totalFeeStroops} stroops for ${operationCount} operation(s)) exceeds the maximum sponsored fee of ${policy.maxFeeStroops} stroops.`,
      400
    );
  }

  return {
    innerTxHash: decoded.hash().toString('hex'),
    innerSource: decoded.source,
    operationTypes,
    operationCount,
    baseFeePerOpStroops,
    totalFeeStroops,
  };
}

export interface SponsorTransactionInput {
  communityId: string;
  memberAddress: string;
  signedXdr: string;
  ipAddress?: string | null;
  policy?: FeeSponsorshipPolicy;
  secretProvider?: FeeSponsorSecretProvider;
}

export interface SponsorTransactionResult {
  txHash: string;
  sponsorPublicKey: string;
  feeStroops: string;
  operationTypes: string[];
  auditLogId: string;
}

async function resolveSponsorCredentials(
  communityId: string,
  secretProvider: FeeSponsorSecretProvider
): Promise<{ secret: string; publicKey: string }> {
  const secret = await secretProvider.getSecret(communityId);
  if (!secret) {
    throw new FeeSponsorshipError(
      'SPONSOR_NOT_CONFIGURED',
      'Fee sponsorship is not configured for this community.',
      503
    );
  }

  try {
    const keypair = Keypair.fromSecret(secret);
    return { secret, publicKey: keypair.publicKey() };
  } catch {
    // Deliberately omit the underlying SDK error so secret material can never leak.
    logger.error('Configured fee sponsor key is not a valid Stellar secret seed', { communityId });
    throw new FeeSponsorshipError(
      'SPONSOR_NOT_CONFIGURED',
      'Fee sponsorship is not configured for this community.',
      503
    );
  }
}

/**
 * Verifies policy, membership, and daily caps; records a reservation in
 * `audit_log`; wraps the member-signed inner transaction in a fee-bump signed
 * by the community fee sponsor account; submits to Horizon; and finalizes the
 * audit trail entry.
 */
export async function sponsorMemberTransaction(
  input: SponsorTransactionInput
): Promise<SponsorTransactionResult> {
  const policy = input.policy ?? loadFeeSponsorshipPolicy();
  const secretProvider = input.secretProvider ?? envFeeSponsorSecretProvider;

  const sponsor = await resolveSponsorCredentials(input.communityId, secretProvider);
  const evaluated = evaluateInnerTransactionPolicy({
    signedXdr: input.signedXdr,
    memberAddress: input.memberAddress,
    policy,
  });

  const auditLogId = await db.transaction(async (client) => {
    const communityRes = await client.query<{ id: string }>(
      'SELECT id FROM communities WHERE id = $1 AND deleted_at IS NULL',
      [input.communityId]
    );
    if (communityRes.rows.length === 0) {
      throw new FeeSponsorshipError('COMMUNITY_NOT_FOUND', 'Community not found.', 404);
    }

    const memberRes = await client.query<{ role: string }>(
      `SELECT role
         FROM members
        WHERE community_id = $1
          AND stellar_address = $2
          AND deleted_at IS NULL`,
      [input.communityId, input.memberAddress]
    );
    if (memberRes.rows.length === 0) {
      throw new FeeSponsorshipError(
        'NOT_COMMUNITY_MEMBER',
        'Only active community members can request fee sponsorship.',
        403
      );
    }

    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
      `fee-sponsor:${input.communityId}:${input.memberAddress}`,
    ]);

    // Failed attempts count too: a transaction that fails on-chain still
    // charges the sponsor its fee, so releasing the cap on failure would let a
    // member drain the fee account with transactions built to fail.
    const usageRes = await client.query<{ tx_count: number; fee_stroops: string }>(
      `SELECT
         COUNT(*)::int AS tx_count,
         COALESCE(SUM((after_state->>'feeStroops')::bigint), 0)::text AS fee_stroops
       FROM audit_log
       WHERE action = 'fee_bump_sponsored'
         AND resource_type = 'community'
         AND resource_id = $1
         AND actor_address = $2
         AND created_at >= ((CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date AT TIME ZONE 'UTC')
         AND created_at < (((CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date + 1) AT TIME ZONE 'UTC')`,
      [input.communityId, input.memberAddress]
    );

    const usedTxCount = Number(usageRes.rows[0]?.tx_count ?? 0);
    const usedStroops = Number(usageRes.rows[0]?.fee_stroops ?? 0);

    if (usedTxCount + 1 > policy.dailyTxCap) {
      throw new FeeSponsorshipError(
        'DAILY_CAP_EXCEEDED',
        `Daily sponsored transaction cap (${policy.dailyTxCap} per UTC day) exceeded.`,
        429
      );
    }

    if (usedStroops + evaluated.totalFeeStroops > policy.dailyStroopsCap) {
      throw new FeeSponsorshipError(
        'DAILY_CAP_EXCEEDED',
        `Daily sponsored fee cap (${policy.dailyStroopsCap} stroops per UTC day) exceeded.`,
        429
      );
    }

    const auditInsert = await client.query<{ id: string }>(
      `INSERT INTO audit_log
         (actor_address, ip_address, action, resource_type, resource_id, after_state)
       VALUES ($1, $2, 'fee_bump_sponsored', 'community', $3, $4::jsonb)
       RETURNING id`,
      [
        input.memberAddress,
        input.ipAddress ?? null,
        input.communityId,
        JSON.stringify({
          status: 'reserved',
          feeStroops: String(evaluated.totalFeeStroops),
          baseFeePerOpStroops: evaluated.baseFeePerOpStroops,
          operationCount: evaluated.operationCount,
          operationTypes: evaluated.operationTypes,
          sponsorPublicKey: sponsor.publicKey,
          innerSource: evaluated.innerSource,
          innerTxHash: evaluated.innerTxHash,
        }),
      ]
    );

    return auditInsert.rows[0].id;
  });

  let txHash: string;
  try {
    txHash = await submitFeeBumpTransaction({
      innerTransactionXdr: input.signedXdr.trim(),
      sponsorSecret: sponsor.secret,
      baseFee: String(evaluated.baseFeePerOpStroops),
    });
  } catch (err) {
    try {
      await db.query(
        `UPDATE audit_log
            SET after_state = COALESCE(after_state, '{}'::jsonb) || jsonb_build_object('status', 'failed')
          WHERE id = $1`,
        [auditLogId]
      );
    } catch (auditErr) {
      logger.error('Failed to mark sponsored fee audit entry as failed', {
        auditLogId,
        error: auditErr instanceof Error ? auditErr.message : String(auditErr),
      });
    }
    throw err;
  }

  await db.query(
    `UPDATE audit_log
        SET after_state = COALESCE(after_state, '{}'::jsonb) || jsonb_build_object('status', 'submitted', 'txHash', $2::text)
      WHERE id = $1`,
    [auditLogId, txHash]
  );

  return {
    txHash,
    sponsorPublicKey: sponsor.publicKey,
    feeStroops: String(evaluated.totalFeeStroops),
    operationTypes: evaluated.operationTypes,
    auditLogId,
  };
}
