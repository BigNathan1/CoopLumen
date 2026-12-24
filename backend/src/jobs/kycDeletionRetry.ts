import { PoolClient } from 'pg';
import { db } from '../db';
import { deleteSep12Customer, sanitizeProviderError } from '../services/sep12';
import { logger } from '../utils/logger';

export const DEFAULT_INITIAL_RETRY_DELAY_MS = 5 * 60 * 1000;
export const MAX_RETRY_DELAY_MS = 24 * 60 * 60 * 1000;

export interface EnqueueKycDeletionJobParams {
  publicKey: string;
  provider: string;
  providerReference: string | null;
  errorMessage: string;
}

export interface KycDeletionJobRow {
  id: string;
  stellar_address: string;
  provider: string;
  provider_reference: string | null;
  attempts: number;
  max_attempts: number;
}

export interface ProcessKycDeletionResult {
  completed: number;
  retried: number;
  failed: number;
}

/**
 * Exponential backoff delay for retrying failed SEP-12 customer deletions:
 * 5m, 10m, 20m, 40m, ... capped at 24 hours.
 */
export function computeNextRetryDelayMs(attempts: number): number {
  const exponent = Math.max(0, attempts - 1);
  return Math.min(DEFAULT_INITIAL_RETRY_DELAY_MS * 2 ** exponent, MAX_RETRY_DELAY_MS);
}

/**
 * Persists a retryable SEP-12 customer deletion job inside the caller's
 * database transaction so local erasure and retry scheduling commit atomically.
 */
export async function enqueueKycDeletionJob(
  client: PoolClient,
  params: EnqueueKycDeletionJobParams
): Promise<string> {
  const nextRetryAt = new Date(Date.now() + DEFAULT_INITIAL_RETRY_DELAY_MS);
  const result = await client.query<{ id: string }>(
    `INSERT INTO kyc_deletion_jobs (
       stellar_address,
       provider,
       provider_reference,
       status,
       attempts,
       last_error,
       next_retry_at
     )
     VALUES ($1, $2, $3, 'pending', 1, $4, $5)
     RETURNING id`,
    [
      params.publicKey,
      params.provider,
      params.providerReference,
      sanitizeProviderError(params.errorMessage),
      nextRetryAt.toISOString(),
    ]
  );

  return result.rows[0].id;
}

/**
 * Retries due pending SEP-12 customer deletion jobs. Completed jobs are marked
 * `completed`; jobs that exhaust `max_attempts` transition to `failed` for
 * operator follow-up.
 */
export async function processPendingKycDeletionJobs(limit = 20): Promise<ProcessKycDeletionResult> {
  const dueJobs = await db.query<KycDeletionJobRow>(
    `SELECT id, stellar_address, provider, provider_reference, attempts, max_attempts
       FROM kyc_deletion_jobs
      WHERE status = 'pending'
        AND next_retry_at <= NOW()
      ORDER BY next_retry_at ASC
      LIMIT $1`,
    [limit]
  );

  const summary: ProcessKycDeletionResult = { completed: 0, retried: 0, failed: 0 };

  for (const job of dueJobs) {
    try {
      const outcome = await deleteSep12Customer({
        publicKey: job.stellar_address,
        provider: job.provider,
        providerReference: job.provider_reference,
      });

      await db.query(
        `UPDATE kyc_deletion_jobs
            SET status = 'completed',
                completed_at = NOW(),
                last_error = NULL
          WHERE id = $1`,
        [job.id]
      );

      logger.info('Completed retried SEP-12 customer deletion', {
        jobId: job.id,
        provider: job.provider,
        alreadyAbsent: outcome.alreadyAbsent,
      });
      summary.completed += 1;
    } catch (error) {
      const safeError = sanitizeProviderError(error);
      const nextAttempts = job.attempts + 1;

      if (nextAttempts >= job.max_attempts) {
        await db.query(
          `UPDATE kyc_deletion_jobs
              SET status = 'failed',
                  attempts = $2,
                  last_error = $3
            WHERE id = $1`,
          [job.id, nextAttempts, safeError]
        );

        logger.error('SEP-12 customer deletion exhausted retries', {
          jobId: job.id,
          provider: job.provider,
          attempts: nextAttempts,
          error: safeError,
        });
        summary.failed += 1;
      } else {
        const nextRetryAt = new Date(Date.now() + computeNextRetryDelayMs(nextAttempts));
        await db.query(
          `UPDATE kyc_deletion_jobs
              SET attempts = $2,
                  last_error = $3,
                  next_retry_at = $4
            WHERE id = $1`,
          [job.id, nextAttempts, safeError, nextRetryAt.toISOString()]
        );

        logger.warn('SEP-12 customer deletion retry failed; rescheduled', {
          jobId: job.id,
          provider: job.provider,
          attempts: nextAttempts,
          nextRetryAt: nextRetryAt.toISOString(),
          error: safeError,
        });
        summary.retried += 1;
      }
    }
  }

  return summary;
}

let timer: NodeJS.Timeout | null = null;
let running = false;

async function tick(): Promise<void> {
  if (running) return;
  running = true;
  try {
    const result = await processPendingKycDeletionJobs();
    if (result.completed > 0 || result.retried > 0 || result.failed > 0) {
      logger.info('KYC deletion retry sweep finished', result);
    }
  } catch (error) {
    logger.error('KYC deletion retry job failed', { error });
  } finally {
    running = false;
  }
}

/**
 * Starts the periodic SEP-12 customer deletion retry sweep. The timer is
 * unref'd so it never keeps the process alive on its own.
 */
export function startKycDeletionRetryJob(intervalMs: number): void {
  if (timer) return;
  timer = setInterval(() => void tick(), intervalMs);
  timer.unref();
}

/** Stops the periodic SEP-12 customer deletion retry sweep. */
export function stopKycDeletionRetryJob(): void {
  if (!timer) return;
  clearInterval(timer);
  timer = null;
}
