import { z } from 'zod';
import { isValidStellarPublicKey } from '../utils/stellar';

export const accountParamsSchema = z.object({
  publicKey: z
    .string()
    .trim()
    .refine(isValidStellarPublicKey, { message: 'publicKey must be a valid Stellar public key' }),
});

/** Paging options forwarded to Horizon's `/accounts/{id}/operations`. */
export const accountOperationsQuerySchema = z.object({
  cursor: z
    .string()
    .trim()
    .regex(/^\d+$/, 'cursor must be a paging token returned by a previous page')
    .optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  order: z.enum(['asc', 'desc']).default('desc'),
});

export type AccountOperationsQuery = z.infer<typeof accountOperationsQuerySchema>;
export type AccountParamsInput = z.infer<typeof accountParamsSchema>;
