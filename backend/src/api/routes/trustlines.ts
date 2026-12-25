import { Request, Response, Router, NextFunction } from 'express';
import { Keypair } from '@stellar/stellar-sdk';
import {
  buildSponsoredTrustline,
  buildUnsignedSetTrustlineFlags,
  buildUnsignedTrustline,
  hasTrustline,
} from '../../contracts/trustlines';
import {
  buildSponsoredTrustlineSchema,
  buildTrustlineFlagsSchema,
  buildTrustlineSchema,
} from '../schemas/trustline';
import { requireAuth, requireRole } from '../middleware/auth';
import { writeLimiter } from '../middleware/rateLimit';
import { validateBody } from '../middleware/validate';
import { mapHorizonError } from '../utils/horizonError';
import { db } from '../../db';
import { logger } from '../../utils/logger';

export const trustlineRouter = Router();

const DEFAULT_MAX_SPONSORED_RESERVES_PER_COMMUNITY = 100;

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function getReserveSponsorSecret(communityId: string): string | null {
  const mapRaw = process.env.RESERVE_SPONSOR_COMMUNITY_SECRETS;
  if (mapRaw && mapRaw.trim().length > 0) {
    try {
      const parsed = JSON.parse(mapRaw) as Record<string, unknown>;
      const candidate = parsed?.[communityId];
      if (typeof candidate === 'string' && candidate.trim().length > 0) {
        return candidate.trim();
      }
    } catch {
      logger.error('RESERVE_SPONSOR_COMMUNITY_SECRETS is not valid JSON');
    }
  }
  const fallback = process.env.RESERVE_SPONSOR_SECRET?.trim();
  return fallback && fallback.length > 0 ? fallback : null;
}

/** Build a changeTrust transaction for signing by the account's wallet. */
trustlineRouter.post('/build', async (req: Request, res: Response): Promise<void> => {
  const parsed = buildTrustlineSchema.safeParse(req.body);

  if (!parsed.success) {
    res.status(400).json({
      data: null,
      meta: {
        errors: parsed.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      },
      error: 'Validation failed',
    });
    return;
  }

  try {
    const xdr = await buildUnsignedTrustline(parsed.data);
    res.status(200).json({ data: { xdr } });
  } catch (error) {
    const mapped = mapHorizonError(error);
    res.status(mapped.status).json({ data: null, error: mapped.message });
  }
});

/**
 * POST /api/v1/trustlines/build-sponsored
 *
 * Builds a CAP-33 sponsored-reserve trustline transaction signed by the
 * community sponsor account so members without XLM can co-sign and submit it.
 */
trustlineRouter.post(
  '/build-sponsored',
  requireAuth,
  writeLimiter,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const parsed = buildSponsoredTrustlineSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        data: null,
        meta: {
          errors: parsed.error.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
        },
        error: 'Validation failed',
      });
      return;
    }

    const { communityId, accountPublicKey, assetCode, assetIssuer, limit } = parsed.data;

    if (req.auth!.address !== accountPublicKey) {
      res.status(403).json({
        data: null,
        error: 'Members may only request sponsored reserves for their own account.',
      });
      return;
    }

    const sponsorSecret = getReserveSponsorSecret(communityId);
    if (!sponsorSecret) {
      res.status(503).json({
        data: null,
        error: 'Reserve sponsorship is not configured for this community.',
      });
      return;
    }

    try {
      Keypair.fromSecret(sponsorSecret);
    } catch {
      logger.error('Configured reserve sponsor key is invalid', { communityId });
      res.status(503).json({
        data: null,
        error: 'Reserve sponsorship is not configured for this community.',
      });
      return;
    }

    const cap = parsePositiveInt(
      process.env.RESERVE_SPONSOR_MAX_PER_COMMUNITY,
      DEFAULT_MAX_SPONSORED_RESERVES_PER_COMMUNITY
    );

    try {
      const outcome = await db.transaction(async (client) => {
        const communityRes = await client.query<{ id: string }>(
          'SELECT id FROM communities WHERE id = $1 AND deleted_at IS NULL',
          [communityId]
        );
        if (communityRes.rows.length === 0) {
          return { status: 404 as const, error: 'Community not found' };
        }

        const memberRes = await client.query<{ role: string }>(
          `SELECT role FROM members
           WHERE community_id = $1 AND stellar_address = $2 AND deleted_at IS NULL`,
          [communityId, accountPublicKey]
        );
        if (memberRes.rows.length === 0) {
          return {
            status: 403 as const,
            error: 'Only active community members can request a sponsored trustline reserve.',
          };
        }

        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
          `reserve-sponsor:${communityId}`,
        ]);

        const countRes = await client.query<{ count: number }>(
          `SELECT COUNT(*)::int AS count
             FROM audit_log
            WHERE action = 'trustline_reserve_sponsored'
              AND resource_type = 'community'
              AND resource_id = $1`,
          [communityId]
        );
        const used = Number(countRes.rows[0]?.count ?? 0);

        // A member who already holds a reservation for this asset (built but maybe
        // not yet submitted) can rebuild without using up another slot of the cap.
        const priorRes = await client.query<{ id: string }>(
          `SELECT id
             FROM audit_log
            WHERE action = 'trustline_reserve_sponsored'
              AND resource_type = 'community'
              AND resource_id = $1
              AND actor_address = $2
              AND after_state->>'assetCode' = $3
              AND after_state->>'assetIssuer' = $4
            LIMIT 1`,
          [communityId, accountPublicKey, assetCode, assetIssuer]
        );
        const alreadyReserved = priorRes.rows.length > 0;

        if (!alreadyReserved && used >= cap) {
          return {
            status: 429 as const,
            error: `Community sponsored reserve cap (${cap}) has been reached.`,
          };
        }

        const alreadyTrusted = await hasTrustline(accountPublicKey, assetCode, assetIssuer);
        if (alreadyTrusted) {
          return {
            status: 409 as const,
            error: `Account already holds a trustline for ${assetCode}.`,
          };
        }

        const built = await buildSponsoredTrustline({
          accountPublicKey,
          sponsorSecret,
          assetCode,
          assetIssuer,
          limit,
        });

        if (!alreadyReserved) {
          await client.query(
            `INSERT INTO audit_log
               (actor_address, ip_address, action, resource_type, resource_id, after_state)
             VALUES ($1, $2, 'trustline_reserve_sponsored', 'community', $3, $4::jsonb)`,
            [
              accountPublicKey,
              req.ip ?? null,
              communityId,
              JSON.stringify({
                assetCode,
                assetIssuer,
                sponsorPublicKey: built.sponsorPublicKey,
                reserveXlm: built.reserveXlm,
              }),
            ]
          );
        }

        return {
          status: 200 as const,
          data: {
            ...built,
            remainingSponsored: Math.max(0, cap - used - (alreadyReserved ? 0 : 1)),
          },
        };
      });

      if (outcome.status !== 200) {
        res.status(outcome.status).json({ data: null, error: outcome.error });
        return;
      }

      res.status(200).json({ data: outcome.data });
    } catch (error) {
      if ((error as { response?: unknown })?.response) {
        const mapped = mapHorizonError(error);
        res.status(mapped.status).json({ data: null, error: mapped.message });
        return;
      }
      next(error);
    }
  }
);

/**
 * POST /api/v1/trustlines/build-flags
 * Builds an unsigned `setTrustLineFlags` transaction so a community admin or
 * treasurer can approve or revoke a member's trustline on an AUTH_REQUIRED asset.
 */
trustlineRouter.post(
  '/build-flags',
  requireAuth,
  validateBody(buildTrustlineFlagsSchema),
  requireRole(['admin', 'treasurer']),
  async (req: Request, res: Response): Promise<void> => {
    const {
      issuerPublicKey,
      trustorPublicKey,
      assetCode,
      authorized,
      authorizedToMaintainLiabilities,
      clawbackEnabled,
    } = req.body as {
      issuerPublicKey: string;
      trustorPublicKey: string;
      assetCode: string;
      authorized?: boolean;
      authorizedToMaintainLiabilities?: boolean;
      clawbackEnabled?: boolean;
    };

    try {
      const xdr = await buildUnsignedSetTrustlineFlags({
        issuerPublicKey,
        trustorPublicKey,
        assetCode,
        flags: {
          ...(authorized !== undefined && { authorized }),
          ...(authorizedToMaintainLiabilities !== undefined && {
            authorizedToMaintainLiabilities,
          }),
          ...(clawbackEnabled !== undefined && { clawbackEnabled }),
        },
      });
      res.status(200).json({ data: { xdr } });
    } catch (error) {
      const mapped = mapHorizonError(error);
      res.status(mapped.status).json({ data: null, error: mapped.message });
    }
  }
);
