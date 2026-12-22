import { z } from 'zod';

const isoDate = z
  .string()
  .trim()
  .refine((value) => !Number.isNaN(Date.parse(value)), 'Must be an ISO 8601 date');

export const reportParamsSchema = z.object({
  communityId: z.string().uuid('communityId must be a valid UUID'),
});

export const reportQuerySchema = z
  .object({
    from: isoDate.optional(),
    to: isoDate.optional(),
  })
  .superRefine(({ from, to }, context) => {
    if (from && to && Date.parse(from) > Date.parse(to)) {
      context.addIssue({
        code: 'custom',
        path: ['to'],
        message: '`to` must not be before `from`',
      });
    }
  });
