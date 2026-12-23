import { Router, Request, Response, NextFunction } from 'express';
import { verifyKycWebhookSignature, verifyWebhookSignature } from '../middleware/webhookSignature';
import { validateBody } from '../middleware/validate';
import { requireAuth } from '../middleware/auth';
import { writeLimiter } from '../middleware/rateLimit';
import {
  isTransactionEventType,
  kycWebhookSchema,
  KycWebhookPayload,
  registerWebhookSchema,
  RegisterWebhookInput,
  stellarWebhookSchema,
  StellarWebhookPayload,
  transactionEventDataSchema,
} from '../schemas/webhook';
import { logTransactionConfirmation } from '../../services/transactionLog';
import { logger } from '../../utils/logger';
import { db } from '../../db';

export const webhookRouter = Router();

interface WebhookRegistrationRow {
  id: string;
  url: string;
  event_types: string[];
  created_at: string;
}

/**
 * POST /api/v1/webhooks
 * Registers an https endpoint of the authenticated account for transaction
 * confirmations. This router is mounted ahead of the API-wide limiter for the
 * sake of the signed deliveries below, so this route brings its own.
 */
webhookRouter.post(
  '/',
  writeLimiter,
  requireAuth,
  validateBody(registerWebhookSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const { url, eventTypes } = req.body as RegisterWebhookInput;

    try {
      const [registration] = await db.query<WebhookRegistrationRow>(
        `INSERT INTO webhook_registrations (owner_address, url, event_types)
         VALUES ($1, $2, $3)
         ON CONFLICT (owner_address, url) DO NOTHING
         RETURNING id, url, event_types, created_at`,
        [req.auth!.address, url, eventTypes]
      );
      if (!registration) {
        res.status(409).json({ data: null, error: 'This URL is already registered' });
        return;
      }

      res.status(201).json({
        data: {
          id: registration.id,
          url: registration.url,
          eventTypes: registration.event_types,
          createdAt: registration.created_at,
        },
      });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * POST /api/v1/webhooks/stellar
 * Receives Stellar account/transaction event notifications from a trusted
 * webhook source. The request must carry a valid HMAC-SHA256 signature (see
 * `verifyWebhookSignature`) computed over the raw request body with
 * `STELLAR_WEBHOOK_SECRET`; requests without one are rejected before the
 * body is even validated.
 *
 * `transaction.*` events are written to `transactions_log`. A failed write is
 * answered with a 500 so that the source redelivers the event.
 */
webhookRouter.post(
  '/stellar',
  verifyWebhookSignature,
  validateBody(stellarWebhookSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const { eventId, eventType, occurredAt, data } = req.body as StellarWebhookPayload;

    logger.info('Received Stellar webhook event', { eventId, eventType });

    try {
      if (isTransactionEventType(eventType)) {
        const { transactionHash, sourceAccount } = transactionEventDataSchema.parse(data);
        const logged = await logTransactionConfirmation({
          eventId,
          eventType,
          occurredAt,
          txHash: transactionHash,
          sourceAddress: sourceAccount,
        });
        if (!logged) {
          logger.info('Ignored a repeated transaction confirmation', { eventId, transactionHash });
        }
      }

      res.status(200).json({ data: { received: true, eventId } });
    } catch (error) {
      next(error);
    }
  }
);

interface KycRecordRow {
  id: string;
  status: KycWebhookPayload['status'];
  verified_at: string | null;
}

/**
 * POST /api/v1/webhooks/kyc
 * Applies a signed status callback from a third-party KYC provider to the
 * community-scoped KYC record for the supplied Stellar address.
 */
webhookRouter.post(
  '/kyc',
  verifyKycWebhookSignature,
  validateBody(kycWebhookSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const payload = req.body as KycWebhookPayload;

    try {
      const metadata = {
        ...payload.metadata,
        lastEventId: payload.eventId,
        lastEventAt: payload.occurredAt,
      };
      const rows = await db.query<KycRecordRow>(
        `INSERT INTO kyc_records (
           community_id,
           stellar_address,
           status,
           provider,
           provider_reference,
           verified_at,
           rejected_reason,
           metadata
         )
         SELECT $1, $2, $3, $4, $5,
                CASE WHEN $3 = 'verified' THEN $6::timestamptz ELSE NULL END,
                CASE WHEN $3 = 'rejected' THEN $7 ELSE NULL END,
                $8::jsonb
          WHERE EXISTS (
            SELECT 1 FROM communities WHERE id = $1 AND deleted_at IS NULL
          )
         ON CONFLICT (community_id, stellar_address) DO UPDATE SET
           status = EXCLUDED.status,
           provider = EXCLUDED.provider,
           provider_reference = EXCLUDED.provider_reference,
           verified_at = CASE
             WHEN EXCLUDED.status = 'verified'
               THEN COALESCE(kyc_records.verified_at, EXCLUDED.verified_at)
             ELSE kyc_records.verified_at
           END,
           rejected_reason = CASE
             WHEN EXCLUDED.status = 'rejected' THEN EXCLUDED.rejected_reason
             ELSE NULL
           END,
           metadata = COALESCE(kyc_records.metadata, '{}'::jsonb) || EXCLUDED.metadata
         RETURNING id, status, verified_at`,
        [
          payload.communityId,
          payload.stellarAddress,
          payload.status,
          payload.provider,
          payload.providerReference,
          payload.occurredAt,
          payload.rejectionReason ?? null,
          JSON.stringify(metadata),
        ]
      );

      const record = rows[0];
      if (!record) {
        res.status(404).json({ data: null, error: 'Community not found' });
        return;
      }

      logger.info('Applied KYC provider webhook event', {
        eventId: payload.eventId,
        provider: payload.provider,
        status: record.status,
        kycRecordId: record.id,
      });
      res.status(200).json({
        data: {
          received: true,
          eventId: payload.eventId,
          recordId: record.id,
          status: record.status,
          verifiedAt: record.verified_at,
        },
      });
    } catch (error) {
      next(error);
    }
  }
);
