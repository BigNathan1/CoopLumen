import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { db } from '../../db';
import { StellarService } from '../../contracts/stellar';
import { logger } from '../../utils/logger';
import { parsePagination, pageMeta, parseSort, queryString } from '../utils/http';
import { validateBody, validateParams, validateQuery } from '../middleware/validate';
import { requireAuth, requireRole } from '../middleware/auth';
import { writeLimiter } from '../middleware/rateLimit';
import { isValidStellarPublicKey } from '../utils/stellar';
import { mapHorizonError } from '../utils/horizonError';
import {
  createCommunitySchema,
  updateCommunitySchema,
  addMemberSchema,
  updateMemberSchema,
  setAvatarSchema,
  communityIdParamsSchema,
  inviteIdParamsSchema,
  createInviteSchema,
  redeemInviteSchema,
  membershipRequestParamsSchema,
  createMembershipRequestSchema,
  declineMembershipRequestSchema,
  listMembershipRequestsQuerySchema,
  getCommunitiesQuerySchema,
  setDisplayNameSchema,
  memberParamsSchema,
} from '../schemas/community';
import { getRestoreGraceDays } from '../utils/restoreGrace';
import { recordAudit } from '../utils/audit';
import { checkInviteUsability, generateInviteToken, hashInviteToken } from '../utils/inviteToken';

export const communityRouter: Router = Router();

/** A member row as returned by the members endpoints. */
interface MemberRow {
  stellar_address: string;
  role: string;
  joined_at: string;
  display_name: string | null;
}

interface Community {
  id: string;
  name: string;
  description: string | null;
  issuer_public_key: string;
  asset_code: string;
  asset_issuer: string;
  avatar_url: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

interface CommunityWithSettings extends Community {
  settings: Record<string, unknown>;
}

interface CommunityDetail extends CommunityWithSettings {
  member_count: number;
}

interface CommunityToken {
  asset_code: string;
  asset_issuer: string;
  total_supply: string;
  description: string | null;
  icon_url: string | null;
}

interface CommunityStatisticsRow {
  total_transactions: number;
  total_token_supply: string;
}

interface DatabaseError extends Error {
  code?: string;
  constraint?: string;
}

const VALID_ROLES = ['admin', 'treasurer', 'member', 'observer'];
const COMMUNITY_NAME_EXISTS = {
  code: 'COMMUNITY_NAME_EXISTS',
  message: 'A community with this name already exists.',
} as const;
const COMMUNITY_CREATE_FAILED = {
  code: 'COMMUNITY_CREATE_FAILED',
  message: 'Unable to create community.',
} as const;
const COMMUNITY_UPDATE_FAILED = {
  code: 'COMMUNITY_UPDATE_FAILED',
  message: 'Unable to update community.',
} as const;

function normalizeCommunityName(name: string): string {
  return name.trim().toLowerCase();
}

function isDuplicateCommunityNameError(error: unknown): error is DatabaseError {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    'constraint' in error &&
    (error as DatabaseError).code === '23505' &&
    (error as DatabaseError).constraint === 'communities_name_key'
  );
}

function duplicateCommunityNameResponse(res: Response): void {
  res.status(409).json({
    data: null,
    error: COMMUNITY_NAME_EXISTS,
  });
}

function databaseFailureResponse(
  res: Response,
  status: 500,
  error: typeof COMMUNITY_CREATE_FAILED | typeof COMMUNITY_UPDATE_FAILED
): void {
  res.status(status).json({
    data: null,
    error,
  });
}

async function findCommunityByNormalizedName(
  name: string,
  excludeId?: string
): Promise<{ id: string } | undefined> {
  const params: unknown[] = [normalizeCommunityName(name)];
  let sql = 'SELECT id FROM communities WHERE LOWER(BTRIM(name)) = $1 AND deleted_at IS NULL';

  if (excludeId) {
    params.push(excludeId);
    sql += ` AND id <> $${params.length}`;
  }

  const [existing] = await db.query<{ id: string }>(sql, params);
  return existing;
}

async function getCommunityWithSettings(id: string): Promise<CommunityWithSettings | undefined> {
  const [community] = await db.query<CommunityWithSettings>(
    `SELECT c.*, COALESCE(cs.settings, '{}'::jsonb) AS settings
     FROM communities c
     LEFT JOIN community_settings cs ON cs.community_id = c.id
     WHERE c.id = $1 AND c.deleted_at IS NULL`,
    [id]
  );

  return community;
}

async function getCommunityDetail(id: string): Promise<CommunityDetail | undefined> {
  const [community] = await db.query<CommunityDetail>(
    `SELECT c.*,
            COALESCE(cs.settings, '{}'::jsonb) AS settings,
            COALESCE(member_counts.member_count, 0)::int AS member_count
     FROM communities c
     LEFT JOIN community_settings cs ON cs.community_id = c.id
     LEFT JOIN LATERAL (
       SELECT COUNT(*)::int AS member_count
       FROM members m
       WHERE m.community_id = c.id AND m.deleted_at IS NULL
     ) member_counts ON TRUE
     WHERE c.id = $1 AND c.deleted_at IS NULL`,
    [id]
  );

  return community;
}

/**
 * @route GET /api/v1/communities
 * @access Public
 * @description Paginated, searchable, sortable list of communities.
 * @param {number} [page] - 1-based page number.
 * @param {number} [limit] - Page size, capped at 100.
 * @param {string} [search] - Full-text search over name and description.
 * @param {string} [sortBy=created_at] - One of created_at | name | updated_at.
 * @param {string} [order=desc] - One of asc | desc.
 * @returns {200} `{ data: Community[], meta: PageMeta }`
 * @see docs/openapi.yaml — GET /api/v1/communities
 */
communityRouter.get('/', validateQuery(getCommunitiesQuerySchema), async (req, res, next) => {
  try {
    const query = req.query as unknown as {
      page: number;
      limit: number;
      offset?: number;
      search: string;
      sortBy: 'created_at' | 'name' | 'updated_at';
      order: 'ASC' | 'DESC';
    };
    const { page: queryPage, limit, offset: queryOffset, search, sortBy, order } = query;
    const offset = queryOffset ?? (queryPage - 1) * limit;
    const page = queryOffset !== undefined ? Math.floor(queryOffset / limit) + 1 : queryPage;

    const clauses = ['deleted_at IS NULL'];
    const params: unknown[] = [];
    if (search) {
      params.push(search);
      clauses.push(
        `to_tsvector('english', name || ' ' || COALESCE(description, '')) @@ plainto_tsquery('english', $${params.length})`
      );
    }
    const where = `WHERE ${clauses.join(' AND ')}`;

    const [{ count }] = await db.query<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM communities ${where}`,
      params
    );

    const listParams = [...params, limit, offset];
    const communities = await db.query<Community>(
      `SELECT * FROM communities ${where}
         ORDER BY ${sortBy} ${order}
         LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
      listParams
    );

    res.json({
      data: communities,
      meta: pageMeta(count, { page, limit, offset }),
    });
  } catch (err) {
    next(err);
  }
});

/**
 * @route GET /api/v1/communities/search
 * @access Public
 * @description Dedicated full-text search over community name and description.
 * @param {string} q - Required search query text; 400 if missing or blank.
 * @param {number} [page] - 1-based page number.
 * @param {number} [limit] - Page size, capped at 100.
 * @param {string} [sortBy=created_at] - One of created_at | name | updated_at.
 * @param {string} [order=desc] - One of asc | desc.
 * @returns {200} `{ data: Community[], meta: PageMeta }`
 * @returns {400} Missing or blank `q` query parameter.
 * @see docs/openapi.yaml — GET /api/v1/communities/search
 */
communityRouter.get('/search', async (req, res, next) => {
  try {
    const q = queryString(req.query.q).trim();
    if (!q) {
      res.status(400).json({ data: null, error: 'Query parameter "q" is required' });
      return;
    }

    const pagination = parsePagination(req);
    const { sortBy, order } = parseSort(req, ['created_at', 'name', 'updated_at'], 'created_at');

    const where = `WHERE deleted_at IS NULL AND to_tsvector('english', name || ' ' || COALESCE(description, '')) @@ plainto_tsquery('english', $1)`;
    const params: unknown[] = [q];

    const [{ count }] = await db.query<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM communities ${where}`,
      params
    );

    const listParams = [...params, pagination.limit, pagination.offset];
    const communities = await db.query<Community>(
      `SELECT * FROM communities ${where}
       ORDER BY ${sortBy} ${order}
       LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
      listParams
    );

    res.json({ data: communities, meta: pageMeta(count, pagination) });
  } catch (err) {
    next(err);
  }
});

/**
 * @route GET /api/v1/communities/deleted
 * @access Authenticated
 * @description Lists the caller's "Recently deleted" communities: soft-deleted
 * communities inside the restore grace period where the caller is an active
 * admin. Most recently deleted first.
 * @returns {200} `{ data: DeletedCommunity[], meta: { graceDays } }` where each item
 * carries `deleted_at`, `deleted_by` and `restorable_until`.
 * @see docs/openapi.yaml — GET /api/v1/communities/deleted
 */
communityRouter.get('/deleted', requireAuth, async (req, res, next) => {
  try {
    const graceDays = getRestoreGraceDays();
    const communities = await db.query<
      Community & { deleted_at: string; deleted_by: string | null }
    >(
      `SELECT c.id, c.name, c.description, c.asset_code, c.avatar_url,
              c.deleted_at, c.deleted_by,
              c.deleted_at + ($2 * INTERVAL '1 day') AS restorable_until
         FROM communities c
         JOIN members m
           ON m.community_id = c.id
          AND m.stellar_address = $1
          AND m.role = 'admin'
          AND m.deleted_at IS NULL
        WHERE c.deleted_at IS NOT NULL
          AND c.deleted_at >= NOW() - ($2 * INTERVAL '1 day')
        ORDER BY c.deleted_at DESC`,
      [req.auth!.address, graceDays]
    );
    res.json({ data: communities, meta: { graceDays } });
  } catch (err) {
    next(err);
  }
});

/**
 * @route GET /api/v1/communities/:id
 * @access Public
 * @description Single community enriched with member count, token list, and statistics.
 * @param {string} id - Community UUID.
 * @returns {200} `{ data: CommunityDetail }`
 * @returns {404} Community not found or soft-deleted.
 * @see docs/openapi.yaml — GET /api/v1/communities/{id}
 */
communityRouter.get('/:id', validateParams(communityIdParamsSchema), async (req, res, next) => {
  try {
    const community = await getCommunityDetail(req.params.id);
    if (!community) {
      res.status(404).json({ data: null, error: 'Community not found' });
      return;
    }

    const [tokens, [statisticsRow]] = await Promise.all([
      db.query<CommunityToken>(
        `SELECT asset_code, asset_issuer, total_supply, description, icon_url
         FROM tokens
         WHERE community_id = $1`,
        [community.id]
      ),
      db.query<CommunityStatisticsRow>(
        `SELECT
           COALESCE((SELECT COUNT(*)::int FROM transactions_log WHERE community_id = $1), 0) AS total_transactions,
           COALESCE((SELECT SUM(total_supply) FROM tokens WHERE community_id = $1), 0)::text AS total_token_supply`,
        [community.id]
      ),
    ]);

    res.json({
      data: {
        community: {
          ...community,
          tokens,
        },
        statistics: {
          totalTransactions: statisticsRow.total_transactions,
          totalTokenSupply: Number(statisticsRow.total_token_supply),
        },
      },
    });
  } catch (err) {
    next(err);
  }
});

/**
 * @route POST /api/v1/communities
 * @access Public
 * @description Registers a new community and records a `community_created` audit
 * event to `transactions_log` in the same database transaction as the insert.
 * @param {string} body.name - 2-64 characters, must be unique among active communities.
 * @param {string} [body.description] - Up to 500 characters.
 * @param {string} body.issuerPublicKey - Stellar StrKey of the treasury/issuer account.
 * @param {string} body.assetCode - 1-12 character Stellar asset code.
 * @param {string} body.assetIssuer - Stellar StrKey of the asset issuer.
 * @returns {201} `{ data: Community }`
 * @returns {400} Validation failure (Zod), errors nested under `meta.errors`.
 * @returns {409} Community name already taken.
 * @see docs/openapi.yaml — POST /api/v1/communities
 */
communityRouter.post(
  '/',
  requireAuth,
  writeLimiter,
  validateBody(createCommunitySchema),
  async (req: Request, res: Response) => {
    try {
      const { name, description, issuerPublicKey, assetCode, assetIssuer } = req.body as {
        name: string;
        description?: string;
        issuerPublicKey: string;
        assetCode: string;
        assetIssuer: string;
      };

      if (req.auth!.address !== issuerPublicKey) {
        res.status(403).json({
          data: null,
          error: 'issuerPublicKey must be the authenticated address',
        });
        return;
      }

      const existing = await findCommunityByNormalizedName(name);
      if (existing) {
        duplicateCommunityNameResponse(res);
        return;
      }

      const community = await db.transaction(async (client) => {
        const result = await client.query<Community>(
          `INSERT INTO communities (name, description, issuer_public_key, asset_code, asset_issuer)
           VALUES ($1, $2, $3, $4, $5)
           RETURNING *`,
          [name, description ?? null, issuerPublicKey, assetCode, assetIssuer]
        );
        const created = result.rows[0];
        // The creator becomes the community's first admin so someone can
        // manage roles and settings from the moment it exists.
        await client.query(
          `INSERT INTO members (community_id, stellar_address, role)
           VALUES ($1, $2, 'admin')`,
          [created.id, issuerPublicKey]
        );
        await client.query(
          `INSERT INTO transactions_log (community_id, actor_address, action, metadata)
           VALUES ($1, $2, 'community_created', $3)`,
          [created.id, issuerPublicKey, JSON.stringify({ name, asset_code: assetCode })]
        );
        return created;
      });

      res.status(201).json({ data: { ...community, settings: {} } });
    } catch (err) {
      if (isDuplicateCommunityNameError(err)) {
        duplicateCommunityNameResponse(res);
        return;
      }

      logger.error('Failed to create community', {
        name: (req.body as { name?: string }).name,
        error: err instanceof Error ? err.message : 'Unknown error',
      });
      databaseFailureResponse(res, 500, COMMUNITY_CREATE_FAILED);
    }
  }
);

/**
 * @route PUT /api/v1/communities/:id
 * @access Public
 * @description Updates name, description, and/or per-community settings.
 * @param {string} id - Community UUID.
 * @param {string} [body.name] - 2-64 characters, must be unique among active communities.
 * @param {string|null} [body.description] - Up to 500 characters.
 * @param {object} [body.settings] - Upserted into `community_settings`; admin only. Unknown keys are rejected.
 * @returns {200} `{ data: Community }`
 * @returns {403} Caller is not an admin/treasurer, or is a treasurer changing `settings`.
 * @returns {404} Community not found or soft-deleted.
 * @returns {409} Community name already taken by another community.
 * @see docs/openapi.yaml — PUT /api/v1/communities/{id}
 */
communityRouter.put(
  '/:id',
  requireAuth,
  requireRole(['admin', 'treasurer']),
  writeLimiter,
  validateParams(communityIdParamsSchema),
  validateBody(updateCommunitySchema),
  async (req: Request, res: Response) => {
    try {
      const { name, description, settings } = req.body as {
        name?: string;
        description?: string | null;
        settings?: Record<string, unknown>;
      };

      // Settings drive lending limits, invite policy and approval thresholds,
      // so unlike the profile fields they are an admin-only change.
      if (settings !== undefined && req.memberRole !== 'admin') {
        res.status(403).json({
          data: null,
          error: 'Requires community role: admin to change settings',
        });
        return;
      }

      const community = await getCommunityWithSettings(req.params.id);
      if (!community) {
        res.status(404).json({ data: null, error: 'Community not found' });
        return;
      }

      if (
        name !== undefined &&
        normalizeCommunityName(name) !== normalizeCommunityName(community.name)
      ) {
        const dup = await findCommunityByNormalizedName(name, community.id);
        if (dup) {
          duplicateCommunityNameResponse(res);
          return;
        }
      }

      const updated = await db.transaction(async (client) => {
        const result = await client.query<Community>(
          `UPDATE communities
           SET name = CASE WHEN $1::boolean THEN $2 ELSE name END,
               description = CASE WHEN $3::boolean THEN $4 ELSE description END
           WHERE id = $5
           RETURNING *`,
          [
            name !== undefined,
            name ?? null,
            description !== undefined,
            description ?? null,
            community.id,
          ]
        );
        if (settings !== undefined) {
          await client.query(
            `INSERT INTO community_settings (community_id, settings)
             VALUES ($1, $2)
             ON CONFLICT (community_id) DO UPDATE SET settings = EXCLUDED.settings`,
            [community.id, JSON.stringify(settings)]
          );
        }

        return {
          ...result.rows[0],
          settings: settings ?? community.settings,
        };
      });

      await recordAudit(req, {
        action: 'community.updated',
        resourceType: 'community',
        resourceId: community.id,
        communityId: community.id,
        before: {
          ...(name !== undefined && { name: community.name }),
          ...(description !== undefined && { description: community.description }),
          ...(settings !== undefined && { settings: community.settings }),
        },
        after: {
          ...(name !== undefined && { name: updated.name }),
          ...(description !== undefined && { description: updated.description }),
          ...(settings !== undefined && { settings: updated.settings }),
        },
      });

      res.json({ data: updated });
    } catch (err) {
      if (isDuplicateCommunityNameError(err)) {
        duplicateCommunityNameResponse(res);
        return;
      }

      logger.error('Failed to update community', {
        communityId: req.params.id,
        error: err instanceof Error ? err.message : 'Unknown error',
      });
      databaseFailureResponse(res, 500, COMMUNITY_UPDATE_FAILED);
    }
  }
);

/**
 * @route DELETE /api/v1/communities/:id
 * @access Public
 * @description Soft-deletes a community by setting `deleted_at`.
 * @param {string} id - Community UUID.
 * @returns {200} `{ data: { id, deleted: true } }`
 * @returns {400} `:id` is not a valid UUID.
 * @returns {404} Community not found or already soft-deleted.
 * @see docs/openapi.yaml — DELETE /api/v1/communities/{id}
 */
communityRouter.delete(
  '/:id',
  requireAuth,
  writeLimiter,
  requireRole(['admin']),
  async (req, res, next) => {
    if (!z.string().uuid().safeParse(req.params.id).success) {
      res.status(400).json({
        data: null,
        error: 'Validation failed',
        meta: { errors: [{ path: 'id', message: 'id must be a valid UUID' }] },
      });
      return;
    }

    try {
      const result = await db.query<{ id: string }>(
        `UPDATE communities SET deleted_at = NOW(), deleted_by = $2
         WHERE id = $1 AND deleted_at IS NULL RETURNING id`,
        [req.params.id, req.auth!.address]
      );
      if (result.length === 0) {
        res.status(404).json({ data: null, error: 'Community not found' });
        return;
      }
      await recordAudit(req, {
        action: 'community.deleted',
        resourceType: 'community',
        resourceId: result[0].id,
        communityId: result[0].id,
        after: { deleted: true },
      });
      res.json({ data: { id: result[0].id, deleted: true } });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * @route POST /api/v1/communities/:id/restore
 * @access Community admin
 * @description Restores a soft-deleted community while it is still inside the
 * restore grace period (`COMMUNITY_RESTORE_GRACE_DAYS`, default 30). Any active
 * admin of the community may restore it, not only the admin who deleted it.
 * @param {string} id - Community UUID.
 * @returns {200} `{ data: { id, restored: true } }`
 * @returns {403} Caller is not an admin of the community.
 * @returns {404} Community does not exist.
 * @returns {409} Community is not deleted, or a live community now uses its name.
 * @returns {410} The grace period has elapsed.
 * @see docs/openapi.yaml — POST /api/v1/communities/{id}/restore
 */
communityRouter.post(
  '/:id/restore',
  requireAuth,
  writeLimiter,
  validateParams(communityIdParamsSchema),
  requireRole(['admin']),
  async (req, res, next) => {
    try {
      const graceDays = getRestoreGraceDays();
      const restored = await db.query<{ id: string }>(
        `UPDATE communities SET deleted_at = NULL, deleted_by = NULL
          WHERE id = $1
            AND deleted_at IS NOT NULL
            AND deleted_at >= NOW() - ($2 * INTERVAL '1 day')
        RETURNING id`,
        [req.params.id, graceDays]
      );
      if (restored.length > 0) {
        await recordAudit(req, {
          action: 'community.restored',
          resourceType: 'community',
          resourceId: restored[0].id,
          communityId: restored[0].id,
          after: { deleted: false },
        });
        res.json({ data: { id: restored[0].id, restored: true } });
        return;
      }

      // Nothing was restored: say why, so the caller knows whether to retry.
      const [community] = await db.query<{ deleted_at: string | null }>(
        'SELECT deleted_at FROM communities WHERE id = $1',
        [req.params.id]
      );
      if (!community) {
        res.status(404).json({ data: null, error: 'Community not found' });
        return;
      }
      if (community.deleted_at === null) {
        res.status(409).json({ data: null, error: 'Community is not deleted' });
        return;
      }
      res.status(410).json({
        data: null,
        error: `Restore period of ${graceDays} days has elapsed`,
      });
    } catch (err) {
      if ((err as { code?: string }).code === '23505') {
        res.status(409).json({
          data: null,
          error: 'A community with this name already exists; rename it before restoring',
        });
        return;
      }
      next(err);
    }
  }
);

/**
 * @route GET /api/v1/communities/:id/members
 * @access Public
 * @description Paginated member list with optional role filter.
 * @param {string} id - Community UUID.
 * @param {number} [page] - 1-based page number.
 * @param {number} [limit] - Page size, capped at 100.
 * @param {string} [role] - One of admin | treasurer | member | observer; ignored if unrecognized.
 * @returns {200} `{ data: Member[], meta: PageMeta }`
 * @see docs/openapi.yaml — GET /api/v1/communities/{id}/members
 */
communityRouter.get('/:id/members', async (req, res, next) => {
  try {
    const role = queryString(req.query.role).trim();
    if (role && !VALID_ROLES.includes(role)) {
      res.status(400).json({
        data: null,
        error: 'Validation failed',
        meta: {
          errors: [{ path: 'role', message: `role must be one of: ${VALID_ROLES.join(', ')}` }],
        },
      });
      return;
    }

    const pagination = parsePagination(req);
    const clauses = ['community_id = $1', 'deleted_at IS NULL'];
    const params: unknown[] = [req.params.id];
    if (role) {
      params.push(role);
      clauses.push(`role = $${params.length}`);
    }
    const where = `WHERE ${clauses.join(' AND ')}`;

    const [{ count }] = await db.query<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM members ${where}`,
      params
    );

    const listParams = [...params, pagination.limit, pagination.offset];
    const members = await db.query<MemberRow>(
      `SELECT stellar_address, role, joined_at, display_name FROM members ${where}
       ORDER BY joined_at
       LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
      listParams
    );

    res.json({ data: members, meta: pageMeta(count, pagination) });
  } catch (err) {
    next(err);
  }
});

/**
 * @route POST /api/v1/communities/:id/members
 * @access Public
 * @description Adds a member after validating the Stellar address. Re-adding a
 * previously removed address reactivates it rather than failing on conflict.
 * @param {string} id - Community UUID.
 * @param {string} body.stellarAddress - 56-character Stellar StrKey.
 * @param {string} [body.role=member] - One of admin | treasurer | member | observer.
 * @returns {201} `{ data: Member }`
 * @returns {400} Validation failure (Zod), errors nested under `meta.errors`.
 * @returns {404} Community not found or soft-deleted.
 * @see docs/openapi.yaml — POST /api/v1/communities/{id}/members
 */
communityRouter.post(
  '/:id/members',
  requireAuth,
  requireRole(['admin']),
  writeLimiter,
  validateBody(addMemberSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { stellarAddress, role } = req.body as { stellarAddress: string; role?: string };

      const [community] = await db.query<Community>(
        'SELECT id FROM communities WHERE id = $1 AND deleted_at IS NULL',
        [req.params.id]
      );
      if (!community) {
        res.status(404).json({ data: null, error: 'Community not found' });
        return;
      }

      const result = await db.query<MemberRow>(
        `INSERT INTO members (community_id, stellar_address, role)
         VALUES ($1, $2, $3)
         ON CONFLICT (community_id, stellar_address)
         DO UPDATE SET role = EXCLUDED.role, deleted_at = NULL
         RETURNING stellar_address, role, joined_at, display_name`,
        [req.params.id, stellarAddress, role ?? 'member']
      );
      await recordAudit(req, {
        action: 'member.added',
        resourceType: 'member',
        resourceId: stellarAddress,
        communityId: req.params.id,
        after: { role: result[0].role },
      });
      res.status(201).json({ data: result[0] });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * @route GET /api/v1/communities/:id/members/:address
 * @access Public
 * @description Fetches a single member's details.
 * @param {string} id - Community UUID.
 * @param {string} address - Stellar StrKey; rejected with 400 if not structurally valid.
 * @returns {200} `{ data: Member }`
 * @returns {400} `address` is not a structurally valid Stellar StrKey.
 * @returns {404} Member not found or soft-removed.
 * @see docs/openapi.yaml — GET /api/v1/communities/{id}/members/{address}
 */
communityRouter.get('/:id/members/:address', async (req, res, next) => {
  try {
    if (!isValidStellarPublicKey(req.params.address)) {
      res.status(400).json({ data: null, error: 'Invalid Stellar address' });
      return;
    }

    const [member] = await db.query<MemberRow>(
      `SELECT stellar_address, role, joined_at, display_name FROM members
       WHERE community_id = $1 AND stellar_address = $2 AND deleted_at IS NULL`,
      [req.params.id, req.params.address]
    );
    if (!member) {
      res.status(404).json({ data: null, error: 'Member not found' });
      return;
    }
    res.json({ data: member });
  } catch (err) {
    next(err);
  }
});

/**
 * @route PUT /api/v1/communities/:id/members/:address
 * @access Public
 * @description Updates a member's role.
 * @param {string} id - Community UUID.
 * @param {string} address - Stellar StrKey; rejected with 400 if not structurally valid.
 * @param {string} body.role - One of admin | treasurer | member | observer.
 * @returns {200} `{ data: Member }`
 * @returns {400} Invalid `role`, or `address` is not a structurally valid Stellar StrKey.
 * @returns {404} Member not found or soft-removed.
 * @see docs/openapi.yaml — PUT /api/v1/communities/{id}/members/{address}
 */
communityRouter.put(
  '/:id/members/:address',
  requireAuth,
  requireRole(['admin']),
  writeLimiter,
  validateBody(updateMemberSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!isValidStellarPublicKey(req.params.address)) {
        res.status(400).json({ data: null, error: 'Invalid Stellar address' });
        return;
      }

      const { role } = req.body as { role: string };
      const result = await db.query<MemberRow & { previous_role: string }>(
        `UPDATE members AS m SET role = $1
           FROM (SELECT role FROM members
                  WHERE community_id = $2 AND stellar_address = $3 AND deleted_at IS NULL) AS prev
         WHERE m.community_id = $2 AND m.stellar_address = $3 AND m.deleted_at IS NULL
         RETURNING m.stellar_address, m.role, m.joined_at, m.display_name, prev.role AS previous_role`,
        [role, req.params.id, req.params.address]
      );
      if (result.length === 0) {
        res.status(404).json({ data: null, error: 'Member not found' });
        return;
      }
      const { previous_role: previousRole, ...member } = result[0];
      await recordAudit(req, {
        action: 'member.role_changed',
        resourceType: 'member',
        resourceId: member.stellar_address,
        communityId: req.params.id,
        before: { role: previousRole },
        after: { role: member.role },
      });
      res.json({ data: member });
    } catch (err) {
      next(err);
    }
  }
);
/**
 * @route PUT /api/v1/communities/:id/members/:address/display-name
 * @access Authenticated community member (own name) or community admin (clear only)
 * @description Sets or clears a member's per-community display name. Members
 * manage their own name; admins may only clear (`displayName: null`) another
 * member's name, e.g. to remove an offensive one.
 * @param {string} id - Community UUID.
 * @param {string} address - Stellar StrKey of the member whose name changes.
 * @param {string|null} body.displayName - 1-32 characters, or `null` to clear.
 * @returns {200} `{ data: Member }`
 * @returns {400} Invalid `displayName`, `id` or `address`.
 * @returns {403} Caller is neither the member nor an admin, or an admin tried to set another member's name.
 * @returns {404} Member or community not found.
 * @see docs/openapi.yaml — PUT /api/v1/communities/{id}/members/{address}/display-name
 */
communityRouter.put(
  '/:id/members/:address/display-name',
  requireAuth,
  writeLimiter,
  validateParams(memberParamsSchema),
  validateBody(setDisplayNameSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const caller = req.auth!.address;
      const { displayName } = req.body as { displayName: string | null };
      const isSelf = caller === req.params.address;

      if (!isSelf) {
        const [actor] = await db.query<{ role: string }>(
          `SELECT role FROM members
            WHERE community_id = $1 AND stellar_address = $2 AND deleted_at IS NULL`,
          [req.params.id, caller]
        );
        if (actor?.role !== 'admin') {
          res.status(403).json({ data: null, error: 'You can only change your own display name' });
          return;
        }
        if (displayName !== null) {
          res.status(403).json({
            data: null,
            error: "Admins can clear another member's display name but not set it",
          });
          return;
        }
      }

      const result = await db.query<MemberRow>(
        `UPDATE members m SET display_name = $1
           FROM communities c
          WHERE c.id = m.community_id
            AND c.deleted_at IS NULL
            AND m.community_id = $2
            AND m.stellar_address = $3
            AND m.deleted_at IS NULL
        RETURNING m.stellar_address, m.role, m.joined_at, m.display_name`,
        [displayName, req.params.id, req.params.address]
      );
      if (result.length === 0) {
        res.status(404).json({ data: null, error: 'Member not found' });
        return;
      }
      res.json({ data: result[0] });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * @route DELETE /api/v1/communities/:id/members/:address
 * @access Public
 * @description Soft-removes a member from the community; the address can be re-added later.
 * @param {string} id - Community UUID.
 * @param {string} address - Stellar StrKey; rejected with 400 if not structurally valid.
 * @returns {200} `{ data: { stellar_address, removed: true } }`
 * @returns {400} `address` is not a structurally valid Stellar StrKey.
 * @returns {404} Member not found or already soft-removed.
 * @see docs/openapi.yaml — DELETE /api/v1/communities/{id}/members/{address}
 */
communityRouter.delete(
  '/:id/members/:address',
  requireAuth,
  requireRole(['admin']),
  writeLimiter,
  async (req, res, next) => {
    try {
      if (!isValidStellarPublicKey(req.params.address)) {
        res.status(400).json({ data: null, error: 'Invalid Stellar address' });
        return;
      }

      const result = await db.query<{ stellar_address: string; role?: string }>(
        `UPDATE members SET deleted_at = NOW()
         WHERE community_id = $1 AND stellar_address = $2 AND deleted_at IS NULL
         RETURNING stellar_address, role`,
        [req.params.id, req.params.address]
      );
      if (result.length === 0) {
        res.status(404).json({ data: null, error: 'Member not found' });
        return;
      }
      await recordAudit(req, {
        action: 'member.removed',
        resourceType: 'member',
        resourceId: result[0].stellar_address,
        communityId: req.params.id,
        before: { role: result[0].role ?? null },
        after: { removed: true },
      });
      res.json({ data: { stellar_address: result[0].stellar_address, removed: true } });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * @route GET /api/v1/communities/:id/treasury
 * @access Public
 * @description Returns the treasury (issuer) account's on-chain balances, fetched
 * live from Stellar Horizon via {@link StellarService.getAccountBalance}.
 * @param {string} id - Community UUID.
 * @returns {200} `{ data: { account, balances } }`
 * @returns {404} Community not found or soft-deleted.
 * @see docs/openapi.yaml — GET /api/v1/communities/{id}/treasury
 */
communityRouter.get(
  '/:id/treasury',
  validateParams(communityIdParamsSchema),
  async (req, res, next) => {
    try {
      const [community] = await db.query<Community>(
        'SELECT issuer_public_key FROM communities WHERE id = $1 AND deleted_at IS NULL',
        [req.params.id]
      );
      if (!community) {
        res.status(404).json({ data: null, error: 'Community not found' });
        return;
      }
      const balances = await StellarService.getAccountBalance(community.issuer_public_key);
      res.json({ data: { account: community.issuer_public_key, balances } });
    } catch (err) {
      if ((err as { response?: unknown }).response) {
        const mapped = mapHorizonError(err);
        res.status(mapped.status).json({ data: null, error: mapped.message });
        return;
      }
      next(err);
    }
  }
);

/**
 * @route POST /api/v1/communities/:id/avatar
 * @access Public
 * @description Sets the community's avatar image URL.
 * @param {string} id - Community UUID.
 * @param {string} body.avatarUrl - Absolute URL, up to 2048 characters.
 * @returns {200} `{ data: { id, avatar_url } }`
 * @returns {400} Validation failure (Zod), errors nested under `meta.errors`.
 * @returns {404} Community not found or soft-deleted.
 * @see docs/openapi.yaml — POST /api/v1/communities/{id}/avatar
 */
communityRouter.post(
  '/:id/avatar',
  requireAuth,
  requireRole(['admin', 'treasurer']),
  writeLimiter,
  validateBody(setAvatarSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { avatarUrl } = req.body as { avatarUrl: string };
      const result = await db.query<Community>(
        `UPDATE communities SET avatar_url = $1
         WHERE id = $2 AND deleted_at IS NULL
         RETURNING id, avatar_url`,
        [avatarUrl, req.params.id]
      );
      if (result.length === 0) {
        res.status(404).json({ data: null, error: 'Community not found' });
        return;
      }
      res.json({ data: result[0] });
    } catch (err) {
      next(err);
    }
  }
);

interface MembershipRequestRow {
  id: string;
  community_id: string;
  stellar_address: string;
  message: string | null;
  status: 'pending' | 'approved' | 'declined' | 'withdrawn';
  decision_reason: string | null;
  decided_by: string | null;
  decided_at: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * POST /api/v1/communities/:id/membership-requests
 * Creates a pending join request for the authenticated wallet and notifies community admins.
 */
communityRouter.post(
  '/:id/membership-requests',
  requireAuth,
  writeLimiter,
  validateParams(communityIdParamsSchema),
  validateBody(createMembershipRequestSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const requester = req.auth!.address;
      const { message } = req.body as { message?: string };

      const [community] = await db.query<{ id: string; name: string }>(
        'SELECT id, name FROM communities WHERE id = $1 AND deleted_at IS NULL',
        [req.params.id]
      );
      if (!community) {
        res.status(404).json({ data: null, error: 'Community not found' });
        return;
      }

      const existingMember = await db.query<{ stellar_address: string }>(
        `SELECT stellar_address FROM members
         WHERE community_id = $1 AND stellar_address = $2 AND deleted_at IS NULL`,
        [req.params.id, requester]
      );
      if (existingMember.length > 0) {
        res.status(409).json({ data: null, error: 'Already a member of this community' });
        return;
      }

      let created: MembershipRequestRow;
      try {
        const rows = await db.query<MembershipRequestRow>(
          `INSERT INTO membership_requests (community_id, stellar_address, message)
           VALUES ($1, $2, $3)
           RETURNING *`,
          [req.params.id, requester, message ?? null]
        );
        created = rows[0];
      } catch (err) {
        if ((err as { code?: string }).code === '23505') {
          res.status(409).json({
            data: null,
            error: 'A pending membership request already exists for this community',
          });
          return;
        }
        throw err;
      }

      await db.query(
        `INSERT INTO notifications (stellar_address, community_id, type, title, body, metadata)
         SELECT m.stellar_address, $1, 'membership_request', $2, $3, $4::jsonb
           FROM members m
          WHERE m.community_id = $1 AND m.role = 'admin' AND m.deleted_at IS NULL`,
        [
          req.params.id,
          `New membership request for ${community.name}`,
          message ?? `${requester} requested to join.`,
          JSON.stringify({ requestId: created.id, stellarAddress: requester }),
        ]
      );

      res.status(201).json({ data: created });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * GET /api/v1/communities/:id/membership-requests
 * Lists join requests for a community (admins only).
 */
communityRouter.get(
  '/:id/membership-requests',
  requireAuth,
  requireRole(['admin']),
  validateParams(communityIdParamsSchema),
  validateQuery(listMembershipRequestsQuerySchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { status } = req.query as unknown as { status?: string };
      const pagination = parsePagination(req);
      const conditions = ['community_id = $1'];
      const params: unknown[] = [req.params.id];

      if (status) {
        params.push(status);
        conditions.push(`status = $${params.length}`);
      }

      const where = `WHERE ${conditions.join(' AND ')}`;
      const [{ count }] = await db.query<{ count: number }>(
        `SELECT COUNT(*)::int AS count FROM membership_requests ${where}`,
        params
      );
      const rows = await db.query<MembershipRequestRow>(
        `SELECT * FROM membership_requests ${where}
         ORDER BY created_at DESC
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, pagination.limit, pagination.offset]
      );

      res.json({ data: rows, meta: pageMeta(count, pagination) });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/v1/communities/:id/membership-requests/:requestId/approve
 * Approves a pending join request, adds the requester as a member, and notifies them.
 */
communityRouter.post(
  '/:id/membership-requests/:requestId/approve',
  requireAuth,
  requireRole(['admin']),
  writeLimiter,
  validateParams(membershipRequestParamsSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const admin = req.auth!.address;
      const approved = await db.transaction(async (client) => {
        const updated = await client.query<MembershipRequestRow>(
          `UPDATE membership_requests
              SET status = 'approved', decided_by = $1, decided_at = NOW(), updated_at = NOW()
            WHERE id = $2 AND community_id = $3 AND status = 'pending'
            RETURNING *`,
          [admin, req.params.requestId, req.params.id]
        );
        const row = updated.rows[0];
        if (!row) return null;

        // A removed member who rejoins starts over as a plain member; the old
        // row's role (possibly admin) must not come back with the approval.
        await client.query(
          `INSERT INTO members (community_id, stellar_address, role)
           VALUES ($1, $2, 'member')
           ON CONFLICT (community_id, stellar_address)
           DO UPDATE SET deleted_at = NULL, role = 'member'`,
          [req.params.id, row.stellar_address]
        );

        await client.query(
          `INSERT INTO notifications (stellar_address, community_id, type, title, body, metadata)
           VALUES ($1, $2, 'membership_request_approved', $3, $4, $5::jsonb)`,
          [
            row.stellar_address,
            req.params.id,
            'Membership request approved',
            'Your request to join the community has been approved.',
            JSON.stringify({ requestId: row.id, decidedBy: admin }),
          ]
        );

        return row;
      });

      if (!approved) {
        res.status(404).json({ data: null, error: 'Pending membership request not found' });
        return;
      }

      res.json({ data: approved });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/v1/communities/:id/membership-requests/:requestId/decline
 * Declines a pending join request with a reason and notifies the requester.
 */
communityRouter.post(
  '/:id/membership-requests/:requestId/decline',
  requireAuth,
  requireRole(['admin']),
  writeLimiter,
  validateParams(membershipRequestParamsSchema),
  validateBody(declineMembershipRequestSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const admin = req.auth!.address;
      const { reason } = req.body as { reason: string };

      const declined = await db.transaction(async (client) => {
        const updated = await client.query<MembershipRequestRow>(
          `UPDATE membership_requests
              SET status = 'declined',
                  decision_reason = $1,
                  decided_by = $2,
                  decided_at = NOW(),
                  updated_at = NOW()
            WHERE id = $3 AND community_id = $4 AND status = 'pending'
            RETURNING *`,
          [reason, admin, req.params.requestId, req.params.id]
        );
        const row = updated.rows[0];
        if (!row) return null;

        await client.query(
          `INSERT INTO notifications (stellar_address, community_id, type, title, body, metadata)
           VALUES ($1, $2, 'membership_request_declined', $3, $4, $5::jsonb)`,
          [
            row.stellar_address,
            req.params.id,
            'Membership request declined',
            reason,
            JSON.stringify({ requestId: row.id, decidedBy: admin, reason }),
          ]
        );

        return row;
      });

      if (!declined) {
        res.status(404).json({ data: null, error: 'Pending membership request not found' });
        return;
      }

      res.json({ data: declined });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * DELETE /api/v1/communities/:id/membership-requests/:requestId
 * Allows the original requester to withdraw their own pending request.
 */
communityRouter.delete(
  '/:id/membership-requests/:requestId',
  requireAuth,
  writeLimiter,
  validateParams(membershipRequestParamsSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const caller = req.auth!.address;
      const [existing] = await db.query<MembershipRequestRow>(
        `SELECT * FROM membership_requests WHERE id = $1 AND community_id = $2`,
        [req.params.requestId, req.params.id]
      );

      if (!existing) {
        res.status(404).json({ data: null, error: 'Membership request not found' });
        return;
      }
      if (existing.stellar_address !== caller) {
        res.status(403).json({ data: null, error: 'Only the requester can withdraw this request' });
        return;
      }
      if (existing.status !== 'pending') {
        res.status(409).json({ data: null, error: 'Only pending requests can be withdrawn' });
        return;
      }

      const [withdrawn] = await db.query<MembershipRequestRow>(
        `UPDATE membership_requests
            SET status = 'withdrawn', decided_by = $1, decided_at = NOW(), updated_at = NOW()
          WHERE id = $2 AND community_id = $3 AND status = 'pending'
          RETURNING *`,
        [caller, req.params.requestId, req.params.id]
      );

      res.json({ data: withdrawn });
    } catch (err) {
      next(err);
    }
  }
);

interface CommunityInviteRow {
  id: string;
  community_id: string;
  token_hash?: string;
  created_by: string;
  max_uses: number | null;
  uses_count: number;
  expires_at: string | null;
  revoked_at: string | null;
  revoked_by: string | null;
  created_at: string;
}

/**
 * POST /api/v1/communities/:id/invites
 * Creates a shareable invite link for admins. Only the token hash is stored.
 */
communityRouter.post(
  '/:id/invites',
  requireAuth,
  requireRole(['admin']),
  writeLimiter,
  validateParams(communityIdParamsSchema),
  validateBody(createInviteSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { maxUses = null, expiresInHours = null } = req.body as {
        maxUses?: number | null;
        expiresInHours?: number | null;
      };
      const [community] = await db.query<{ id: string }>(
        'SELECT id FROM communities WHERE id = $1 AND deleted_at IS NULL',
        [req.params.id]
      );
      if (!community) {
        res.status(404).json({ data: null, error: 'Community not found' });
        return;
      }

      const rawToken = generateInviteToken();
      const tokenHash = hashInviteToken(rawToken);
      const expiresAt =
        expiresInHours !== null ? new Date(Date.now() + expiresInHours * 3_600_000) : null;

      const [created] = await db.query<CommunityInviteRow>(
        `INSERT INTO community_invites (community_id, token_hash, created_by, max_uses, expires_at)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, community_id, created_by, max_uses, uses_count, expires_at, revoked_at, revoked_by, created_at`,
        [req.params.id, tokenHash, req.auth!.address, maxUses, expiresAt]
      );

      res.status(201).json({
        data: {
          ...created,
          token: rawToken,
          inviteUrl: `/communities/${req.params.id}/join?token=${encodeURIComponent(rawToken)}`,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * GET /api/v1/communities/:id/invites
 * Lists invites for a community (admins only; never returns token hashes).
 */
communityRouter.get(
  '/:id/invites',
  requireAuth,
  requireRole(['admin']),
  validateParams(communityIdParamsSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const rows = await db.query<CommunityInviteRow>(
        `SELECT id, community_id, created_by, max_uses, uses_count, expires_at, revoked_at, revoked_by, created_at
           FROM community_invites
          WHERE community_id = $1
          ORDER BY created_at DESC`,
        [req.params.id]
      );
      res.json({ data: rows });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * DELETE /api/v1/communities/:id/invites/:inviteId
 * Revokes an invite link (admins only).
 */
communityRouter.delete(
  '/:id/invites/:inviteId',
  requireAuth,
  requireRole(['admin']),
  writeLimiter,
  validateParams(inviteIdParamsSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const [revoked] = await db.query<CommunityInviteRow>(
        `UPDATE community_invites
            SET revoked_at = COALESCE(revoked_at, NOW()),
                revoked_by = COALESCE(revoked_by, $1)
          WHERE id = $2 AND community_id = $3
          RETURNING id, community_id, created_by, max_uses, uses_count, expires_at, revoked_at, revoked_by, created_at`,
        [req.auth!.address, req.params.inviteId, req.params.id]
      );
      if (!revoked) {
        res.status(404).json({ data: null, error: 'Invite not found' });
        return;
      }
      res.json({ data: revoked });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/v1/communities/:id/invites/redeem
 * Redeems a valid invite token while authenticated to join (or request to join).
 */
communityRouter.post(
  '/:id/invites/redeem',
  requireAuth,
  writeLimiter,
  validateParams(communityIdParamsSchema),
  validateBody(redeemInviteSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const caller = req.auth!.address;
      const { token, message } = req.body as { token: string; message?: string };
      const tokenHash = hashInviteToken(token);

      const outcome = await db.transaction(async (client) => {
        const communityRes = await client.query<{
          id: string;
          settings: { inviteMode?: string } | null;
        }>(
          `SELECT c.id, cs.settings
             FROM communities c
             LEFT JOIN community_settings cs ON cs.community_id = c.id
            WHERE c.id = $1 AND c.deleted_at IS NULL`,
          [req.params.id]
        );
        const community = communityRes.rows[0];
        if (!community) {
          return { status: 404, error: 'Community not found' as const };
        }

        const inviteRes = await client.query<CommunityInviteRow>(
          `SELECT id, community_id, created_by, max_uses, uses_count, expires_at, revoked_at, revoked_by, created_at
             FROM community_invites
            WHERE community_id = $1 AND token_hash = $2
            FOR UPDATE`,
          [req.params.id, tokenHash]
        );
        const invite = inviteRes.rows[0];
        if (!invite) {
          return { status: 404, error: 'Invite link is invalid' as const };
        }

        const usability = checkInviteUsability(invite);
        if (usability === 'revoked') {
          return { status: 410, error: 'This invite link has been revoked' as const };
        }
        if (usability === 'expired') {
          return { status: 410, error: 'This invite link has expired' as const };
        }
        if (usability === 'exhausted') {
          return { status: 410, error: 'This invite link has reached its use limit' as const };
        }

        const memberCheck = await client.query<{ stellar_address: string }>(
          `SELECT stellar_address FROM members
            WHERE community_id = $1 AND stellar_address = $2 AND deleted_at IS NULL`,
          [req.params.id, caller]
        );
        if (memberCheck.rows.length > 0) {
          return { status: 409, error: 'Already a member of this community' as const };
        }

        await client.query(
          `UPDATE community_invites SET uses_count = uses_count + 1 WHERE id = $1`,
          [invite.id]
        );

        if (community.settings?.inviteMode === 'request') {
          const reqRes = await client.query<Record<string, unknown>>(
            `INSERT INTO membership_requests (community_id, stellar_address, message)
             VALUES ($1, $2, $3)
             RETURNING *`,
            [req.params.id, caller, message ?? 'Joined via invite link']
          );
          return { status: 201, data: { mode: 'request' as const, request: reqRes.rows[0] } };
        }

        const memberRes = await client.query<{
          stellar_address: string;
          role: string;
          joined_at: string;
        }>(
          `INSERT INTO members (community_id, stellar_address, role)
           VALUES ($1, $2, 'member')
           ON CONFLICT (community_id, stellar_address)
           DO UPDATE SET deleted_at = NULL, role = 'member'
           RETURNING stellar_address, role, joined_at`,
          [req.params.id, caller]
        );
        return { status: 200, data: { mode: 'join' as const, member: memberRes.rows[0] } };
      });

      if ('error' in outcome) {
        res.status(outcome.status).json({ data: null, error: outcome.error });
        return;
      }

      res.status(outcome.status).json({ data: outcome.data });
    } catch (err) {
      if ((err as { code?: string }).code === '23505') {
        res.status(409).json({
          data: null,
          error: 'A pending membership request already exists for this community',
        });
        return;
      }
      next(err);
    }
  }
);
