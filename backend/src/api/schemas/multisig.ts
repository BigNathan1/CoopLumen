import { z } from 'zod';

export const MULTISIG_ACTIONS = [
  'payment',
  'token_issue',
  'trustline',
  'settings_update',
  'member_role_change',
  'signer_update',
  'clawback_recovery',
] as const;

export const MULTISIG_STATUSES = [
  'pending',
  'approved',
  'rejected',
  'executed',
  'expired',
  'cancelled',
] as const;

export const createMultiSigRequestSchema = z.object({
  community_id: z.string().uuid('Invalid community ID').optional(),
  action: z.enum(MULTISIG_ACTIONS),
  title: z.string().min(1, 'Title is required').max(255),
  description: z.string().max(1000).optional().nullable(),
  payload: z.record(z.string(), z.unknown()).optional().default({}),
  transaction_xdr: z.string().optional().nullable(),
  // Defaults to the community's configured threshold; may only raise it.
  required_signatures: z.number().int().min(1).max(20).optional(),
  // The proposer is always the authenticated account. Accepted for backwards
  // compatibility and rejected if it names anyone else.
  proposer_address: z.string().min(1).optional(),
  expires_at: z.string().optional().nullable(),
});

// The approver is the authenticated account; `signed_xdr` must carry its
// signature over the request's transaction when the request has one.
export const approveMultiSigRequestSchema = z.object({
  signed_xdr: z.string().trim().min(1).optional().nullable(),
});

export const rejectMultiSigRequestSchema = z.object({
  reason: z.string().max(500).optional().nullable(),
});

export const executeMultiSigRequestSchema = z.object({
  stellar_tx_hash: z.string().trim().min(1).optional().nullable(),
  signed_xdr: z.string().trim().min(1).optional().nullable(),
});

export const getMultiSigQuerySchema = z.object({
  status: z.enum(MULTISIG_STATUSES).optional(),
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(20),
});

const stellarPublicKey = z
  .string()
  .trim()
  .regex(/^G[A-Z2-7]{55}$/, 'Invalid Stellar public key');

export const buildSignerUpdateSchema = z
  .object({
    accountPublicKey: stellarPublicKey,
    addSigners: z
      .array(
        z.object({
          publicKey: stellarPublicKey,
          weight: z.number().int().min(1).max(255),
        })
      )
      .optional(),
    removeSigners: z.array(stellarPublicKey).optional(),
    masterWeight: z.number().int().min(0).max(255).optional(),
    thresholds: z
      .object({
        low: z.number().int().min(0).max(255).optional(),
        med: z.number().int().min(0).max(255).optional(),
        high: z.number().int().min(0).max(255).optional(),
      })
      .optional(),
  })
  .refine(
    (data) =>
      Boolean(data.addSigners?.length) ||
      Boolean(data.removeSigners?.length) ||
      data.masterWeight !== undefined ||
      data.thresholds?.low !== undefined ||
      data.thresholds?.med !== undefined ||
      data.thresholds?.high !== undefined,
    { message: 'Provide at least one signer or threshold change' }
  );

export type BuildSignerUpdateInput = z.infer<typeof buildSignerUpdateSchema>;
