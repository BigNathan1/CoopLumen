import { Router, Request, Response, NextFunction, RequestHandler } from 'express';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { db } from '../../db';
import { parsePagination, pageMeta } from '../utils/http';
import { validateBody, validateParams, validateQuery } from '../middleware/validate';
import { requireAuth } from '../middleware/auth';
import {
  createMultiSigRequestSchema,
  approveMultiSigRequestSchema,
  rejectMultiSigRequestSchema,
  executeMultiSigRequestSchema,
  getMultiSigQuerySchema,
  buildSignerUpdateSchema,
  type BuildSignerUpdateInput,
} from '../schemas/multisig';
import { buildSignerUpdateTransaction, StellarMultisigError } from '../../contracts/accountSigners';
import { submitSignedXdr } from '../../contracts/transactions';
import { StellarService } from '../../contracts/stellar';
import { mapHorizonError } from '../utils/horizonError';
import {
  MultisigSignatureError,
  addApproverSignature,
  transactionHash,
} from '../utils/multisigSignatures';
import { logger } from '../../utils/logger';

export const multisigRouter: Router = Router();

/**
 * Who may act on a community's multisig requests. Admins and treasurers are
 * the community's treasury co-signers; the Stellar network remains the final
 * authority on whether their signatures meet the account's thresholds.
 */
const SIGNER_ROLES = ['admin', 'treasurer'] as const;

const uuidParamSchema = z.object({
  id: z.string().uuid('Invalid request ID'),
});

const communityIdParamSchema = z.object({
  communityId: z.string().uuid('Invalid community ID'),
});

export interface MultiSigRow {
  id: string;
  community_id: string;
  proposer_address: string;
  action: string;
  title: string;
  description: string | null;
  payload: Record<string, unknown>;
  transaction_xdr: string | null;
  required_signatures: number;
  current_signatures: number;
  status: string;
  stellar_tx_hash: string | null;
  rejection_reason: string | null;
  rejected_by: string | null;
  expires_at: string | null;
  executed_at: string | null;
  created_at: string;
  updated_at: string;
}

/** Express 4 does not catch rejected promises; route them to the error handler. */
function handle(fn: (req: Request, res: Response) => Promise<void>): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    fn(req, res).catch(next);
  };
}

function fail(res: Response, status: number, error: string): void {
  res.status(status).json({ data: null, error });
}

/** True when `address` is an active admin or treasurer of the community. */
async function isSigner(
  client: Pick<PoolClient, 'query'> | null,
  communityId: string,
  address: string
): Promise<boolean> {
  const sql = `SELECT 1 FROM members
                WHERE community_id = $1 AND stellar_address = $2
                  AND deleted_at IS NULL AND role = ANY($3::text[])`;
  const params = [communityId, address, [...SIGNER_ROLES]];
  const rows = client ? (await client.query(sql, params)).rows : await db.query(sql, params);
  return rows.length > 0;
}

/** Configured approval threshold for a community, from its settings. */
function configuredThreshold(settings: Record<string, unknown>): number | undefined {
  if (typeof settings.threshold === 'number') return settings.threshold;
  const multisig = settings.multisig as Record<string, unknown> | undefined;
  return typeof multisig?.threshold === 'number' ? multisig.threshold : undefined;
}

function isExpired(request: MultiSigRow): boolean {
  return request.expires_at !== null && new Date(request.expires_at).getTime() <= Date.now();
}

/**
 * GET /api/v1/multisig/community/:communityId
 * Query requests for a community.
 */
async function getCommunityMultiSigRequests(req: Request, res: Response): Promise<void> {
  const { communityId } = req.params;
  const pagination = parsePagination(req);
  const { limit, offset } = pagination;
  const status = req.query.status as string | undefined;

  const communityRows = await db.query<{ id: string }>(
    'SELECT id FROM communities WHERE id = $1 AND deleted_at IS NULL',
    [communityId]
  );
  if (communityRows.length === 0) {
    fail(res, 404, 'Community not found');
    return;
  }

  let countSql = 'SELECT COUNT(*) as total FROM multisig_requests WHERE community_id = $1';
  let querySql = 'SELECT * FROM multisig_requests WHERE community_id = $1';
  const params: unknown[] = [communityId];

  if (status) {
    params.push(status);
    countSql += ` AND status = $${params.length}`;
    querySql += ` AND status = $${params.length}`;
  }

  querySql += ' ORDER BY created_at DESC';

  const countRes = await db.query<{ total: string }>(countSql, params);
  const total = parseInt(countRes[0]?.total ?? '0', 10);

  params.push(limit, offset);
  querySql += ` LIMIT $${params.length - 1} OFFSET $${params.length}`;

  const rows = await db.query<MultiSigRow>(querySql, params);

  res.status(200).json({
    data: rows,
    meta: pageMeta(total, pagination),
  });
}

/**
 * POST /api/v1/multisig/community/:communityId
 * Create a new multisig request.
 *
 * The caller must be an admin or treasurer of the community and becomes the
 * proposer. The approval threshold comes from the community's settings
 * (default 2); a request may ask for more signatures, never fewer.
 */
async function createMultiSigRequest(req: Request, res: Response): Promise<void> {
  const caller = req.auth!.address;
  const communityId =
    req.params.communityId ?? (req.body as { community_id?: string })?.community_id;
  if (!communityId) {
    fail(res, 400, 'community_id is required');
    return;
  }
  const body = req.body as z.infer<typeof createMultiSigRequestSchema>;

  if (body.proposer_address && body.proposer_address !== caller) {
    fail(res, 403, 'proposer_address must be the authenticated account');
    return;
  }

  const communityRows = await db.query<{ id: string; settings?: Record<string, unknown> }>(
    `SELECT c.id, COALESCE(cs.settings, '{}'::jsonb) AS settings
     FROM communities c
     LEFT JOIN community_settings cs ON cs.community_id = c.id
     WHERE c.id = $1 AND c.deleted_at IS NULL`,
    [communityId]
  );
  if (communityRows.length === 0) {
    fail(res, 404, 'Community not found');
    return;
  }

  if (!(await isSigner(null, communityId, caller))) {
    fail(res, 403, 'Only community admins and treasurers can propose multisig requests');
    return;
  }

  const minimum = configuredThreshold(communityRows[0].settings ?? {}) ?? 2;
  const requested = body.required_signatures;
  if (requested !== undefined && requested < minimum) {
    fail(res, 422, `required_signatures cannot be lower than the community threshold (${minimum})`);
    return;
  }

  if (body.transaction_xdr) {
    try {
      transactionHash(body.transaction_xdr, StellarService.getNetworkPassphrase());
    } catch {
      fail(res, 422, 'transaction_xdr is not a valid transaction envelope for this network');
      return;
    }
  }

  const result = await db.query<MultiSigRow>(
    `INSERT INTO multisig_requests (
      community_id, proposer_address, action, title, description,
      payload, transaction_xdr, required_signatures, current_signatures,
      status, expires_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 0, 'pending', $9)
    RETURNING *`,
    [
      communityId,
      caller,
      body.action,
      body.title,
      body.description ?? null,
      JSON.stringify(body.payload ?? {}),
      body.transaction_xdr ?? null,
      requested ?? minimum,
      body.expires_at ? new Date(body.expires_at) : null,
    ]
  );

  res.status(201).json({ data: result[0] });
}

/**
 * GET /api/v1/multisig/requests/:id
 * Get request detail, including who has approved it.
 */
async function getMultiSigRequest(req: Request, res: Response): Promise<void> {
  const { id } = req.params;
  const rows = await db.query<MultiSigRow>('SELECT * FROM multisig_requests WHERE id = $1', [id]);
  if (rows.length === 0) {
    fail(res, 404, 'MultiSig request not found');
    return;
  }
  const approvals = await db.query<{ signer_address: string; approved_at: string }>(
    `SELECT signer_address, approved_at FROM multisig_approvals
      WHERE request_id = $1 ORDER BY approved_at`,
    [id]
  );

  res.status(200).json({ data: { ...rows[0], approvals } });
}

type Outcome = { status: number; error: string } | { status: 200; data: MultiSigRow };

/**
 * POST /api/v1/multisig/requests/:id/approve
 * A co-signer approves a pending request.
 *
 * When the request carries a transaction, `signed_xdr` is required: it must
 * be the same transaction, signed by the approver's own key. Only that
 * verified signature is merged into the stored envelope. Each signer can
 * approve once; the signature count is derived from recorded approvals.
 */
async function approveMultiSigRequest(req: Request, res: Response): Promise<void> {
  const caller = req.auth!.address;
  const { id } = req.params;
  const { signed_xdr } = (req.body ?? {}) as { signed_xdr?: string | null };

  const outcome = await db.transaction<Outcome>(async (client) => {
    const {
      rows: [request],
    } = await client.query<MultiSigRow>(
      'SELECT * FROM multisig_requests WHERE id = $1 FOR UPDATE',
      [id]
    );
    if (!request) return { status: 404, error: 'MultiSig request not found' };
    if (!(await isSigner(client, request.community_id, caller))) {
      return { status: 403, error: 'Only community admins and treasurers can approve requests' };
    }
    if (request.status !== 'pending') {
      return { status: 409, error: `Cannot approve request with status '${request.status}'` };
    }
    if (isExpired(request)) {
      await client.query(`UPDATE multisig_requests SET status = 'expired' WHERE id = $1`, [id]);
      return { status: 409, error: 'This request has expired' };
    }

    const already = await client.query(
      'SELECT 1 FROM multisig_approvals WHERE request_id = $1 AND signer_address = $2',
      [id, caller]
    );
    if (already.rows.length > 0) {
      return { status: 409, error: 'You have already approved this request' };
    }

    let transactionXdr = request.transaction_xdr;
    if (request.transaction_xdr) {
      if (!signed_xdr) {
        return { status: 422, error: 'signed_xdr is required to approve this request' };
      }
      try {
        transactionXdr = addApproverSignature(
          request.transaction_xdr,
          signed_xdr,
          StellarService.getNetworkPassphrase(),
          caller
        );
      } catch (err) {
        if (err instanceof MultisigSignatureError) return { status: 422, error: err.message };
        throw err;
      }
    }

    await client.query(
      'INSERT INTO multisig_approvals (request_id, signer_address) VALUES ($1, $2)',
      [id, caller]
    );
    const {
      rows: [{ count }],
    } = await client.query<{ count: number }>(
      'SELECT COUNT(*)::int AS count FROM multisig_approvals WHERE request_id = $1',
      [id]
    );
    const signatures = Math.min(count, request.required_signatures);
    const status = count >= request.required_signatures ? 'approved' : 'pending';

    const {
      rows: [updated],
    } = await client.query<MultiSigRow>(
      `UPDATE multisig_requests
          SET current_signatures = $1, status = $2, transaction_xdr = $3
        WHERE id = $4
        RETURNING *`,
      [signatures, status, transactionXdr, id]
    );
    return { status: 200, data: updated };
  });

  if ('error' in outcome) {
    fail(res, outcome.status, outcome.error);
    return;
  }
  res.status(200).json({ data: outcome.data });
}

/**
 * POST /api/v1/multisig/requests/:id/reject
 * A co-signer rejects a pending request, or its proposer withdraws it.
 */
async function rejectMultiSigRequest(req: Request, res: Response): Promise<void> {
  const caller = req.auth!.address;
  const { id } = req.params;
  const { reason } = (req.body ?? {}) as { reason?: string | null };

  const outcome = await db.transaction<Outcome>(async (client) => {
    const {
      rows: [request],
    } = await client.query<MultiSigRow>(
      'SELECT * FROM multisig_requests WHERE id = $1 FOR UPDATE',
      [id]
    );
    if (!request) return { status: 404, error: 'MultiSig request not found' };

    const isProposer = request.proposer_address === caller;
    if (!isProposer && !(await isSigner(client, request.community_id, caller))) {
      return { status: 403, error: 'Only community admins and treasurers can reject requests' };
    }
    if (request.status !== 'pending' && request.status !== 'approved') {
      return { status: 409, error: `Cannot reject request with status '${request.status}'` };
    }

    const {
      rows: [updated],
    } = await client.query<MultiSigRow>(
      `UPDATE multisig_requests
          SET status = $1, rejection_reason = $2, rejected_by = $3
        WHERE id = $4
        RETURNING *`,
      [
        isProposer ? 'cancelled' : 'rejected',
        reason ?? (isProposer ? 'Withdrawn by proposer' : 'Rejected by co-signer'),
        caller,
        id,
      ]
    );
    return { status: 200, data: updated };
  });

  if ('error' in outcome) {
    fail(res, outcome.status, outcome.error);
    return;
  }
  res.status(200).json({ data: outcome.data });
}

/**
 * POST /api/v1/multisig/requests/:id/execute
 * Submits an approved request's transaction, or records one already submitted.
 *
 * - With `signed_xdr`: it must be the request's transaction; it is submitted.
 * - With `stellar_tx_hash`: it must be the hash of the request's transaction
 *   and Horizon must report it as successful. For requests without a stored
 *   transaction, the transaction must have succeeded from the community's
 *   treasury account.
 * - With neither: the stored, co-signed envelope is submitted.
 */
async function executeMultiSigRequest(req: Request, res: Response): Promise<void> {
  const caller = req.auth!.address;
  const { id } = req.params;
  const body = (req.body ?? {}) as { stellar_tx_hash?: string | null; signed_xdr?: string | null };
  const passphrase = StellarService.getNetworkPassphrase();

  const [request] = await db.query<MultiSigRow & { issuer_public_key: string }>(
    `SELECT r.*, c.issuer_public_key
       FROM multisig_requests r JOIN communities c ON c.id = r.community_id
      WHERE r.id = $1`,
    [id]
  );
  if (!request) {
    fail(res, 404, 'MultiSig request not found');
    return;
  }
  if (!(await isSigner(null, request.community_id, caller))) {
    fail(res, 403, 'Only community admins and treasurers can execute requests');
    return;
  }
  if (request.status !== 'approved') {
    fail(res, 409, `Cannot execute request with status '${request.status}'`);
    return;
  }

  const expectedHash = request.transaction_xdr
    ? transactionHash(request.transaction_xdr, passphrase)
    : null;
  let txHash: string;

  try {
    if (body.stellar_tx_hash) {
      const hash = body.stellar_tx_hash.trim().toLowerCase();
      if (expectedHash && hash !== expectedHash) {
        fail(res, 422, "stellar_tx_hash does not match this request's transaction");
        return;
      }
      const record = await StellarService.getTransaction(hash);
      if (!record.successful) {
        fail(res, 422, 'That transaction did not succeed on the network');
        return;
      }
      if (!expectedHash && record.source_account !== request.issuer_public_key) {
        fail(res, 422, "That transaction was not sent from the community's treasury account");
        return;
      }
      txHash = hash;
    } else {
      const envelope = body.signed_xdr ?? request.transaction_xdr;
      if (!envelope) {
        fail(res, 422, 'stellar_tx_hash or signed_xdr is required to execute this request');
        return;
      }
      if (body.signed_xdr) {
        let submittedHash: string;
        try {
          submittedHash = transactionHash(body.signed_xdr, passphrase);
        } catch (err) {
          fail(res, 422, (err as Error).message);
          return;
        }
        if (submittedHash !== expectedHash) {
          fail(res, 422, "signed_xdr is not this request's transaction");
          return;
        }
      }
      txHash = await submitSignedXdr(envelope);
    }
  } catch (err) {
    logger.warn('Multisig execution failed', { requestId: id, error: err });
    const mapped = mapHorizonError(err);
    fail(res, mapped.status, mapped.message);
    return;
  }

  let updated: MultiSigRow[];
  try {
    updated = await db.query<MultiSigRow>(
      `UPDATE multisig_requests
          SET status = 'executed', stellar_tx_hash = $1, executed_at = NOW()
        WHERE id = $2 AND status = 'approved'
        RETURNING *`,
      [txHash, id]
    );
  } catch (err) {
    if ((err as { code?: string }).code === '23505') {
      fail(res, 409, 'That transaction is already recorded against another request');
      return;
    }
    throw err;
  }
  if (updated.length === 0) {
    fail(res, 409, 'This request was changed while it was being executed');
    return;
  }
  res.status(200).json({ data: updated[0] });
}

// Routes. Reads are public, like the community treasury view; every write
// requires a signed-in co-signer. The short aliases (`/:id/sign`,
// `/:id/reject`, `/:id/execute`, `/propose`, `GET /:communityId`) predate the
// `/requests/...` paths and get exactly the same checks.

const listRoute = [
  validateParams(communityIdParamSchema),
  validateQuery(getMultiSigQuerySchema),
  handle(getCommunityMultiSigRequests),
];
const createRoute = [
  requireAuth,
  validateBody(createMultiSigRequestSchema),
  handle(createMultiSigRequest),
];
const approveRoute = [
  requireAuth,
  validateParams(uuidParamSchema),
  validateBody(approveMultiSigRequestSchema),
  handle(approveMultiSigRequest),
];
const rejectRoute = [
  requireAuth,
  validateParams(uuidParamSchema),
  validateBody(rejectMultiSigRequestSchema),
  handle(rejectMultiSigRequest),
];
const executeRoute = [
  requireAuth,
  validateParams(uuidParamSchema),
  validateBody(executeMultiSigRequestSchema),
  handle(executeMultiSigRequest),
];

/**
 * POST /api/v1/multisig/community/:communityId/signers/build
 * Builds an unsigned `setOptions` transaction to add/remove treasury signers or
 * change thresholds after checking that the update cannot lock out the account.
 */
async function buildTreasurySignerUpdate(req: Request, res: Response): Promise<void> {
  const { communityId } = req.params;
  if (!(await isSigner(null, communityId, req.auth!.address))) {
    fail(res, 403, 'Only community admins and treasurers can manage treasury signers');
    return;
  }

  const body = req.body as BuildSignerUpdateInput;

  // Only the community's own treasury (issuer) account may be reconfigured here.
  const [community] = await db.query<{ issuer_public_key: string | null }>(
    'SELECT issuer_public_key FROM communities WHERE id = $1 AND deleted_at IS NULL',
    [communityId]
  );
  if (!community) {
    fail(res, 404, 'Community not found');
    return;
  }
  if (community.issuer_public_key !== body.accountPublicKey) {
    fail(res, 422, "accountPublicKey must be the community's treasury account");
    return;
  }

  try {
    const result = await buildSignerUpdateTransaction(
      body.accountPublicKey,
      {
        addSigners: body.addSigners,
        removeSigners: body.removeSigners,
        masterWeight: body.masterWeight,
        thresholds: body.thresholds,
      },
      {
        server: StellarService.getServer(),
        networkPassphrase: StellarService.getNetwork(),
      }
    );
    res.status(200).json({ data: result });
  } catch (err) {
    if (err instanceof StellarMultisigError) {
      const status = err.code === 'ACCOUNT_NOT_FOUND' ? 404 : 400;
      res.status(status).json({ data: null, error: { code: err.code, message: err.message } });
      return;
    }
    throw err;
  }
}

multisigRouter.get('/community/:communityId', ...listRoute);
multisigRouter.post(
  '/community/:communityId/signers/build',
  requireAuth,
  validateParams(communityIdParamSchema),
  validateBody(buildSignerUpdateSchema),
  handle(buildTreasurySignerUpdate)
);
multisigRouter.post(
  '/community/:communityId',
  requireAuth,
  validateParams(communityIdParamSchema),
  ...createRoute.slice(1)
);
multisigRouter.post('/propose', ...createRoute);
multisigRouter.get('/requests/:id', validateParams(uuidParamSchema), handle(getMultiSigRequest));
multisigRouter.post('/requests/:id/approve', ...approveRoute);
multisigRouter.post('/requests/:id/reject', ...rejectRoute);
multisigRouter.post('/requests/:id/execute', ...executeRoute);
multisigRouter.post('/:id/sign', ...approveRoute);
multisigRouter.post('/:id/reject', ...rejectRoute);
multisigRouter.post('/:id/execute', ...executeRoute);
multisigRouter.get('/:communityId', ...listRoute);
