import { z } from 'zod';
import { isValidStellarPublicKey } from '../utils/stellar';

export const TRANSACTION_EVENT_TYPES = ['transaction.succeeded', 'transaction.failed'] as const;

function isPlainHttpsUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch {
    return false;
  }
}

/** Body of `POST /api/v1/webhooks`. Subscribes to every confirmation by default. */
export const registerWebhookSchema = z.object({
  url: z
    .string()
    .trim()
    .max(2048)
    .refine(isPlainHttpsUrl, 'url must be an https URL without embedded credentials'),
  eventTypes: z
    .array(z.enum(TRANSACTION_EVENT_TYPES))
    .min(1, 'eventTypes must name at least one event')
    .transform((eventTypes) => [...new Set(eventTypes)])
    .default([...TRANSACTION_EVENT_TYPES]),
});

export type RegisterWebhookInput = z.infer<typeof registerWebhookSchema>;

/** The part of a `transaction.*` event's `data` that identifies the transaction. */
export const transactionEventDataSchema = z.object({
  transactionHash: z
    .string()
    .trim()
    .regex(/^[a-fA-F0-9]{64}$/, 'transactionHash must be a 64-character hex string')
    .transform((hash) => hash.toLowerCase()),
  sourceAccount: z
    .string()
    .trim()
    .refine(isValidStellarPublicKey, 'sourceAccount must be a valid Stellar public key'),
});

export function isTransactionEventType(
  eventType: string
): eventType is (typeof TRANSACTION_EVENT_TYPES)[number] {
  return (TRANSACTION_EVENT_TYPES as readonly string[]).includes(eventType);
}

/**
 * Payload shape for incoming Stellar webhook notifications (e.g. from a
 * Horizon-event forwarder or a custom notification relay watching an
 * account). `data` is intentionally loose — event-specific fields vary by
 * `eventType`. Only `transaction.*` events are checked further, because they are
 * written to `transactions_log` and need the transaction they refer to.
 */
export const stellarWebhookSchema = z
  .object({
    eventId: z.string().trim().min(1, 'eventId is required'),
    eventType: z.enum([
      ...TRANSACTION_EVENT_TYPES,
      'account.created',
      'trustline.created',
      'trustline.removed',
      'payment.received',
    ]),
    occurredAt: z.string().datetime({ message: 'occurredAt must be an ISO 8601 timestamp' }),
    data: z.record(z.string(), z.unknown()),
  })
  .superRefine(({ eventType, data }, context) => {
    if (!isTransactionEventType(eventType)) return;

    const parsed = transactionEventDataSchema.safeParse(data);
    for (const issue of parsed.error?.issues ?? []) {
      context.addIssue({
        code: 'custom',
        path: ['data', ...issue.path],
        message: issue.message,
      });
    }
  });

export type StellarWebhookPayload = z.infer<typeof stellarWebhookSchema>;

const stellarAddress = z
  .string()
  .trim()
  .regex(/^G[A-Z2-7]{55}$/, 'stellarAddress must be a valid Stellar public key');

/** Provider-neutral KYC status callback normalized at the API boundary. */
export const kycWebhookSchema = z
  .object({
    eventId: z.string().trim().min(1, 'eventId is required').max(200),
    provider: z.string().trim().min(1, 'provider is required').max(100),
    providerReference: z.string().trim().min(1, 'providerReference is required').max(200),
    communityId: z.string().uuid('communityId must be a valid UUID'),
    stellarAddress,
    status: z.enum(['pending', 'submitted', 'verified', 'rejected', 'expired']),
    occurredAt: z.string().datetime({ message: 'occurredAt must be an ISO 8601 timestamp' }),
    rejectionReason: z.string().trim().min(1).max(1000).optional(),
    metadata: z.record(z.string(), z.unknown()).optional().default({}),
  })
  .superRefine(({ status, rejectionReason }, context) => {
    if (status === 'rejected' && !rejectionReason) {
      context.addIssue({
        code: 'custom',
        path: ['rejectionReason'],
        message: 'rejectionReason is required when status is rejected',
      });
    }
  });

export type KycWebhookPayload = z.infer<typeof kycWebhookSchema>;
