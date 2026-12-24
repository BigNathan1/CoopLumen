import { NextFunction, Request, Response, Router } from 'express';
import { db } from '../../db';
import { enqueueKycDeletionJob } from '../../jobs/kycDeletionRetry';
import { deleteSep12Customer, sanitizeProviderError } from '../../services/sep12';
import { logger } from '../../utils/logger';
import { requireAuth } from '../middleware/auth';
import { validateParams } from '../middleware/validate';
import { accountParamsSchema } from '../schemas/account';
import { revokeRefreshTokensForAddress } from '../utils/refreshToken';

export const accountRouter: Router = Router();

type ExportRow = Record<string, unknown>;

interface KycProviderRow {
  provider: string | null;
  provider_reference: string | null;
}

interface KycProviderTarget {
  provider: string;
  providerReference: string | null;
}

interface FailedKycDeletion extends KycProviderTarget {
  errorMessage: string;
}

function collectKycProviderTargets(rows: KycProviderRow[]): KycProviderTarget[] {
  const byProvider = new Map<string, string | null>();
  for (const row of rows) {
    const trimmed = row.provider?.trim();
    const provider = trimmed && trimmed.length > 0 ? trimmed : 'sep12';
    const existing = byProvider.get(provider);
    if (existing === undefined) {
      byProvider.set(provider, row.provider_reference ?? null);
    } else if (existing === null && row.provider_reference) {
      byProvider.set(provider, row.provider_reference);
    }
  }
  return Array.from(byProvider.entries()).map(([provider, providerReference]) => ({
    provider,
    providerReference,
  }));
}

/**
 * Returns all CoopLumen records directly associated with the authenticated
 * Stellar account. The address in the path must be the session owner so this
 * endpoint cannot be used to enumerate another member's personal data.
 */
accountRouter.get(
  '/:publicKey/export',
  requireAuth,
  validateParams(accountParamsSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const publicKey = req.params.publicKey;

    if (req.auth?.address !== publicKey) {
      res.status(403).json({ data: null, error: 'You may only export your own account data' });
      return;
    }

    try {
      const [
        memberships,
        loans,
        loanEvents,
        reputation,
        notifications,
        kyc,
        trustlines,
        transactions,
        auditEvents,
        multisigRequests,
        webhookRegistrations,
      ] = await Promise.all([
        db.query<ExportRow>('SELECT * FROM members WHERE stellar_address = $1 ORDER BY joined_at', [
          publicKey,
        ]),
        db.query<ExportRow>(
          'SELECT * FROM loans WHERE borrower_address = $1 OR lender_address = $1 ORDER BY created_at',
          [publicKey]
        ),
        db.query<ExportRow>(
          `SELECT event.*
           FROM loan_events event
           JOIN loans loan ON loan.id = event.loan_id
           WHERE loan.borrower_address = $1 OR loan.lender_address = $1
           ORDER BY event.created_at`,
          [publicKey]
        ),
        db.query<ExportRow>(
          'SELECT * FROM reputation_scores WHERE stellar_address = $1 ORDER BY created_at',
          [publicKey]
        ),
        db.query<ExportRow>(
          'SELECT * FROM notifications WHERE stellar_address = $1 ORDER BY created_at',
          [publicKey]
        ),
        db.query<ExportRow>(
          'SELECT * FROM kyc_records WHERE stellar_address = $1 ORDER BY created_at',
          [publicKey]
        ),
        db.query<ExportRow>(
          'SELECT * FROM trustlines WHERE stellar_address = $1 ORDER BY established_at',
          [publicKey]
        ),
        db.query<ExportRow>(
          'SELECT * FROM transactions_log WHERE actor_address = $1 ORDER BY created_at',
          [publicKey]
        ),
        db.query<ExportRow>(
          'SELECT * FROM audit_log WHERE actor_address = $1 ORDER BY created_at',
          [publicKey]
        ),
        db.query<ExportRow>(
          'SELECT * FROM multisig_requests WHERE proposer_address = $1 ORDER BY created_at',
          [publicKey]
        ),
        db.query<ExportRow>(
          'SELECT * FROM webhook_registrations WHERE owner_address = $1 ORDER BY created_at',
          [publicKey]
        ),
      ]);

      const exportedAt = new Date().toISOString();
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="cooplumen-data-${publicKey.slice(0, 10)}.json"`
      );
      res.json({
        data: {
          schemaVersion: '1.0',
          publicKey,
          exportedAt,
          memberships,
          loans,
          loanEvents,
          reputation,
          notifications,
          kyc,
          trustlines,
          transactions,
          auditEvents,
          multisigRequests,
          webhookRegistrations,
        },
        error: null,
      });
    } catch (error) {
      next(error);
    }
  }
);

accountRouter.delete(
  '/:publicKey',
  requireAuth,
  validateParams(accountParamsSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const { publicKey } = req.params as { publicKey: string };
    if (req.auth?.address !== publicKey) {
      res.status(403).json({ data: null, error: 'Accounts may only delete their own data' });
      return;
    }

    try {
      const kycRows = await db.query<KycProviderRow>(
        'SELECT provider, provider_reference FROM kyc_records WHERE stellar_address = $1',
        [publicKey]
      );
      const providerTargets = collectKycProviderTargets(kycRows);
      const failedDeletions: FailedKycDeletion[] = [];

      // Call external SEP-12 provider(s) before opening the database transaction
      // so network latency or provider outages never hold DB locks.
      for (const target of providerTargets) {
        try {
          const outcome = await deleteSep12Customer({
            publicKey,
            provider: target.provider,
            providerReference: target.providerReference,
          });
          logger.info('Deleted SEP-12 customer at provider during account deletion', {
            provider: target.provider,
            alreadyAbsent: outcome.alreadyAbsent,
          });
        } catch (error) {
          const errorMessage = sanitizeProviderError(error);
          logger.error('Failed to delete SEP-12 customer at provider; queueing retry job', {
            provider: target.provider,
            error: errorMessage,
          });
          failedDeletions.push({ ...target, errorMessage });
        }
      }

      const { counts, retryJobIds } = await db.transaction(async (client) => {
        const tableCounts: Record<string, number> = {};
        const remove = async (table: string, column: string): Promise<void> => {
          const result = await client.query(`DELETE FROM ${table} WHERE ${column} = $1`, [
            publicKey,
          ]);
          tableCounts[table] = (tableCounts[table] ?? 0) + (result.rowCount ?? 0);
        };

        await remove('notifications', 'stellar_address');
        await remove('kyc_records', 'stellar_address');
        await remove('reputation_scores', 'stellar_address');
        await remove('trustlines', 'stellar_address');
        await remove('multisig_requests', 'proposer_address');
        await remove('webhook_registrations', 'owner_address');
        await remove('loans', 'borrower_address');
        await remove('loans', 'lender_address');
        await remove('members', 'stellar_address');
        await client.query(
          `UPDATE transactions_log
              SET actor_address = NULL,
                  metadata = COALESCE(metadata, '{}'::jsonb) - 'publicKey' - 'address'
            WHERE actor_address = $1`,
          [publicKey]
        );
        await client.query(
          `UPDATE audit_log SET actor_address = NULL,
             after_state = jsonb_build_object('erased', true)
           WHERE actor_address = $1`,
          [publicKey]
        );

        const queuedIds: string[] = [];
        for (const failure of failedDeletions) {
          const jobId = await enqueueKycDeletionJob(client, {
            publicKey,
            provider: failure.provider,
            providerReference: failure.providerReference,
            errorMessage: failure.errorMessage,
          });
          queuedIds.push(jobId);
        }

        return { counts: tableCounts, retryJobIds: queuedIds };
      });

      revokeRefreshTokensForAddress(publicKey);

      const kycDeletion =
        providerTargets.length === 0
          ? { status: 'not_applicable' as const }
          : retryJobIds.length > 0
            ? { status: 'queued_for_retry' as const, retryJobIds }
            : { status: 'deleted' as const };

      res.status(200).json({
        data: {
          deleted: true,
          publicKey,
          recordsRemoved: counts,
          kycDeletion,
        },
      });
    } catch (error) {
      next(error);
    }
  }
);
