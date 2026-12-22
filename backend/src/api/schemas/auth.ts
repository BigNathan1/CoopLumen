import { z } from 'zod';
import { isValidStellarPublicKey } from '../utils/stellar';

const stellarAddress = z
  .string()
  .trim()
  .refine(isValidStellarPublicKey, { message: 'Invalid Stellar public key' });

export const authChallengeSchema = z.object({
  address: stellarAddress,
});

export const authChallengeParamsSchema = z.object({
  publicKey: stellarAddress,
});

export const authVerifySchema = z.object({
  address: stellarAddress,
  challenge: z.string().trim().min(1).max(500),
  signature: z.string().trim().min(1).max(2000),
});

export const sep10ChallengeQuerySchema = z.object({
  account: stellarAddress,
  memo: z.string().trim().regex(/^\d+$/, { message: 'Memo must be a numeric ID' }).optional(),
  client_domain: z.string().trim().min(1).max(255).optional(),
});

export const sep10VerifySchema = z.object({
  transaction: z.string().trim().min(1).max(10_000),
});
