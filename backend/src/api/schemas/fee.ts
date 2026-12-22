import { z } from 'zod';

export const sponsorFeeSchema = z.object({
  communityId: z.string().uuid('communityId must be a valid UUID'),
  signedXdr: z
    .string()
    .trim()
    .min(1, 'signedXdr is required')
    .max(100_000, 'signedXdr exceeds maximum envelope size'),
});

export type SponsorFeeInput = z.infer<typeof sponsorFeeSchema>;
