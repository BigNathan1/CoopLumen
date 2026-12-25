import type { Request } from 'express';
import { db } from '../../db';
import { logger } from '../../utils/logger';

/** Actions recorded by {@link recordAudit}. Kept as a closed list so they stay greppable. */
export type AuditAction =
  | 'member.added'
  | 'member.removed'
  | 'member.role_changed'
  | 'community.updated'
  | 'community.deleted'
  | 'community.restored'
  | 'token.issue_built'
  | 'token.burn_built'
  | 'token.airdrop_built'
  | 'batch.disbursed'
  | 'loan.defaulted';

export interface AuditEvent {
  action: AuditAction;
  /** What was acted on, e.g. `member`, `community`, `token`, `loan`, `batch`. */
  resourceType: string;
  resourceId?: string | null;
  communityId?: string | null;
  /** Overrides the authenticated address, for system actors or unauthenticated routes. */
  actor?: string | null;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
}

/** Anything with a pg-style `query(text, params)`: the pool wrapper or a transaction client. */
export interface AuditExecutor {
  query: (text: string, params?: unknown[]) => Promise<unknown>;
}

const SECRET_KEY = /secret|seed|password|token|xdr|signature|authorization/i;

/**
 * Drops anything that looks like a credential or a transaction envelope, so a
 * caller that passes a whole request body cannot leak a secret into the trail.
 */
export function redact(value: Record<string, unknown> | null | undefined): string | null {
  if (!value) return null;
  const clean: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (!SECRET_KEY.test(key)) clean[key] = entry;
  }
  return JSON.stringify(clean);
}

/**
 * Appends one entry to `audit_log`. `req` is null for work no request started,
 * such as the scheduled loan-default sweep.
 *
 * Pass a transaction client as `executor` to make the entry commit or roll back
 * with the change it describes. Without one the write goes through the pool
 * and a failure is logged rather than thrown: the caller's change has already
 * happened and must not be reported as failed because the trail could not be
 * written.
 */
export async function recordAudit(
  req: Pick<Request, 'auth' | 'ip' | 'id'> | null,
  event: AuditEvent,
  executor?: AuditExecutor
): Promise<void> {
  const sql = `INSERT INTO audit_log
       (actor_address, ip_address, action, resource_type, resource_id,
        community_id, request_id, before_state, after_state)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb)`;
  const params = [
    event.actor !== undefined ? event.actor : (req?.auth?.address ?? null),
    req?.ip ?? null,
    event.action,
    event.resourceType,
    event.resourceId ?? null,
    event.communityId ?? null,
    req?.id ?? null,
    redact(event.before),
    redact(event.after),
  ];

  if (executor) {
    await executor.query(sql, params);
    return;
  }

  try {
    if (typeof db.query !== 'function') return;
    await db.query(sql, params);
  } catch (error) {
    logger.error('Failed to persist audit event', {
      action: event.action,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}
