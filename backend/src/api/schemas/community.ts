import { z } from 'zod';
import { isValidStellarPublicKey } from '../utils/stellar';

const stellarPublicKey = z
  .string()
  .trim()
  .refine(isValidStellarPublicKey, { message: 'Invalid Stellar public key' });

const role = z.enum(['admin', 'treasurer', 'member', 'observer']);

export const createCommunitySchema = z.object({
  name: z.string().trim().min(2).max(64),
  description: z.string().trim().max(500).optional(),
  issuerPublicKey: stellarPublicKey,
  assetCode: z
    .string()
    .trim()
    .min(1)
    .max(12)
    .regex(/^[a-zA-Z0-9]+$/, { message: 'Asset code must be alphanumeric' }),
  assetIssuer: stellarPublicKey,
});

/**
 * The community settings the platform reads. The schema is strict: a key that
 * is not listed here is rejected rather than stored, so a typo cannot silently
 * configure nothing and the settings page has a documented set to render.
 *
 * - `ltvLimit`: loan-to-value cap for community pool loans (loans route).
 * - `inviteMode`: `open` lets an invite link join directly, `request` turns a
 *   redeemed invite into a membership request (invite redemption).
 * - `threshold`: approvals needed on a multisig request (multisig route).
 * - `loanLimit`, `quorum`, `votingPeriodDays`: governance and lending
 *   defaults seeded for every community.
 */
export const communitySettingsSchema = z
  .object({
    ltvLimit: z
      .number()
      .min(0, { message: 'ltvLimit must be greater than or equal to 0' })
      .max(1, { message: 'ltvLimit must be less than or equal to 1' })
      .optional(),
    inviteMode: z
      .enum(['open', 'request'], {
        message: 'inviteMode must be one of: open, request',
      })
      .optional(),
    threshold: z
      .number()
      .int({ message: 'threshold must be a whole number' })
      .min(1, { message: 'threshold must be at least 1' })
      .max(20, { message: 'threshold must be at most 20' })
      .optional(),
    loanLimit: z
      .number()
      .min(0, { message: 'loanLimit must be greater than or equal to 0' })
      .optional(),
    quorum: z
      .number()
      .min(0, { message: 'quorum must be greater than or equal to 0' })
      .max(1, { message: 'quorum must be less than or equal to 1' })
      .optional(),
    votingPeriodDays: z
      .number()
      .int({ message: 'votingPeriodDays must be a whole number' })
      .min(1, { message: 'votingPeriodDays must be at least 1' })
      .max(365, { message: 'votingPeriodDays must be at most 365' })
      .optional(),
  })
  .strict();

export type CommunitySettings = z.infer<typeof communitySettingsSchema>;

export const updateCommunitySchema = z
  .object({
    name: z.string().trim().min(2).max(64).optional(),
    description: z.string().trim().max(500).nullable().optional(),
    settings: communitySettingsSchema.optional(),
  })
  .superRefine((value, ctx) => {
    if (
      value.name === undefined &&
      value.description === undefined &&
      value.settings === undefined
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['requestBody'],
        message: 'At least one of name, description, or settings must be provided',
      });
    }
  });

export const addMemberSchema = z.object({
  stellarAddress: stellarPublicKey,
  role: role.optional(),
});

export const updateMemberSchema = z.object({
  role,
});

export const setAvatarSchema = z.object({
  avatarUrl: z.string().trim().url({ message: 'avatarUrl must be a valid URL' }).max(2048),
});

/** Validates the `:id` path parameter on treasury and other community routes. */
export const communityIdParamsSchema = z.object({
  id: z.string().uuid({ message: 'Community ID must be a valid UUID' }),
});

export const membershipRequestParamsSchema = z.object({
  id: z.string().uuid({ message: 'Community ID must be a valid UUID' }),
  requestId: z.string().uuid({ message: 'Request ID must be a valid UUID' }),
});

export const createMembershipRequestSchema = z.object({
  message: z.string().trim().max(500).optional(),
});

export const declineMembershipRequestSchema = z.object({
  reason: z.string().trim().min(1, { message: 'Decline reason is required' }).max(500),
});

export const listMembershipRequestsQuerySchema = z.object({
  status: z.enum(['pending', 'approved', 'declined', 'withdrawn']).optional(),
  page: z.coerce
    .number()
    .int()
    .min(1, { message: 'Page must be greater than or equal to 1' })
    .default(1),
  limit: z.coerce
    .number()
    .int()
    .min(1, { message: 'Limit must be greater than or equal to 1' })
    .max(100, { message: 'Limit must be less than or equal to 100' })
    .default(20),
  offset: z.coerce
    .number()
    .int()
    .min(0, { message: 'Offset must be greater than or equal to 0' })
    .optional(),
});

export const inviteIdParamsSchema = z.object({
  id: z.string().uuid({ message: 'Community ID must be a valid UUID' }),
  inviteId: z.string().uuid({ message: 'Invite ID must be a valid UUID' }),
});

export const createInviteSchema = z.object({
  maxUses: z.number().int().positive().max(10_000).nullable().optional(),
  expiresInHours: z
    .number()
    .positive()
    .max(24 * 365)
    .nullable()
    .optional(),
});

export const redeemInviteSchema = z.object({
  token: z.string().trim().min(10, { message: 'Invite token is required' }).max(200),
  message: z.string().trim().max(500).optional(),
});

export const getCommunitiesQuerySchema = z.object({
  page: z.coerce
    .number()
    .int()
    .min(1, { message: 'Page must be greater than or equal to 1' })
    .default(1),
  limit: z.coerce
    .number()
    .int()
    .min(1, { message: 'Limit must be greater than or equal to 1' })
    .max(100, { message: 'Limit must be less than or equal to 100' })
    .default(20),
  offset: z.coerce
    .number()
    .int()
    .min(0, { message: 'Offset must be greater than or equal to 0' })
    .optional(),
  search: z.string().trim().default(''),
  sortBy: z.enum(['created_at', 'name', 'updated_at']).default('created_at'),
  order: z
    .preprocess(
      (val) => (typeof val === 'string' ? val.toUpperCase() : val),
      z.enum(['ASC', 'DESC'])
    )
    .default('DESC'),
});

/** Longest display name a member may set (mirrors `members_display_name_check`). */
export const DISPLAY_NAME_MAX_LENGTH = 32;

const STELLAR_ADDRESS_LOOKALIKE = /^[GM][A-Z2-7]{55,68}$/;

/**
 * A member's per-community display name, or `null` to clear it.
 *
 * Names are trimmed and limited to 1-32 characters. Control and invisible
 * formatting characters (including bidirectional overrides) are rejected, and
 * so is anything shaped like a Stellar address, so a name can never pose as
 * another member's key. HTML-significant characters are allowed because every
 * client escapes on render; rejecting them here would be false safety.
 */
export const setDisplayNameSchema = z.object({
  displayName: z
    .string()
    .trim()
    .min(1, { message: 'displayName must not be empty; send null to clear it' })
    .max(DISPLAY_NAME_MAX_LENGTH, {
      message: `displayName must be at most ${DISPLAY_NAME_MAX_LENGTH} characters`,
    })
    .refine((value) => !/[\p{C}\p{Zl}\p{Zp}]/u.test(value), {
      message: 'displayName must not contain control or invisible characters',
    })
    .refine((value) => !STELLAR_ADDRESS_LOOKALIKE.test(value), {
      message: 'displayName must not look like a Stellar address',
    })
    .nullable(),
});

/** Validates `:id` and `:address` on member sub-resources. */
export const memberParamsSchema = z.object({
  id: z.string().uuid({ message: 'Community ID must be a valid UUID' }),
  address: stellarPublicKey,
});
