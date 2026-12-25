import { Router } from 'express';
import { z } from 'zod';
import { db } from '../../db';
import { parsePagination, pageMeta, parseSort, queryString } from '../utils/http';
import { validateParams, validateQuery } from '../middleware/validate';
import {
  NEUTRAL_SCORE,
  calculateReputationScore,
  computeReputationScore,
} from '../../services/reputation';

export const reputationRouter = Router();

interface ReputationScore {
  id: string;
  stellar_address: string;
  community_id: string;
  score: string;
  total_loans: number;
  on_time_repayments: number;
  defaults: number;
  last_calculated_at: string;
  created_at: string;
  updated_at: string;
}

export const reputationAddressParamsSchema = z.object({
  address: z.string().trim().min(1, 'address is required'),
});

export const reputationQuerySchema = z.object({
  communityId: z.string().trim().min(1).optional(),
});

/**
 * GET /api/v1/reputation
 * Paginated reputation leaderboard. Highest score first by default.
 * Query: page, limit, communityId,
 *        sortBy (score|total_loans|on_time_repayments|defaults|updated_at), order (asc|desc)
 */
reputationRouter.get('/', async (req, res, next) => {
  try {
    const pagination = parsePagination(req);
    const { sortBy, order } = parseSort(
      req,
      ['score', 'total_loans', 'on_time_repayments', 'defaults', 'updated_at'],
      'score'
    );

    const params: unknown[] = [];
    const communityId = queryString(req.query.communityId).trim();
    const where = communityId ? `WHERE community_id = $${params.push(communityId)}` : '';

    const [{ count }] = await db.query<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM reputation_scores ${where}`,
      params
    );

    const listParams = [...params, pagination.limit, pagination.offset];
    const scores = await db.query<ReputationScore>(
      `SELECT * FROM reputation_scores ${where}
       ORDER BY ${sortBy} ${order}
       LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
      listParams
    );

    res.json({ data: scores, meta: pageMeta(count, pagination) });
  } catch (err) {
    next(err);
  }
});

interface RepaymentHistoryRow {
  id: string;
  loan_id: string;
  community_id: string;
  amount: string;
  paid_at: string;
  due_at: string | null;
  on_time: boolean;
}

/**
 * GET /api/v1/reputation/:address
 * A member's reputation across every community they participate in, plus an
 * aggregate score and recent repayment history. Optionally narrowed to a
 * single community via `communityId`.
 */
reputationRouter.get(
  '/:address',
  validateParams(reputationAddressParamsSchema),
  validateQuery(reputationQuerySchema),
  async (req, res, next) => {
    try {
      const address = req.params.address;
      const communityId = queryString(req.query.communityId).trim();

      const params: unknown[] = [address];
      const communityClause = communityId ? `AND community_id = $${params.push(communityId)}` : '';

      const scores = await db.query<ReputationScore>(
        `SELECT * FROM reputation_scores
         WHERE stellar_address = $1 ${communityClause}
         ORDER BY score DESC`,
        params
      );

      const historyParams: unknown[] = [address];
      const historyCommunityClause = communityId
        ? `AND l.community_id = $${historyParams.push(communityId)}`
        : '';

      const history = await db.query<RepaymentHistoryRow>(
        `SELECT r.id,
                r.loan_id,
                l.community_id,
                r.amount,
                r.paid_at,
                l.due_at,
                (l.due_at IS NOT NULL AND r.paid_at <= l.due_at) AS on_time
         FROM loan_repayments r
         JOIN loans l ON l.id = r.loan_id
         WHERE l.borrower_address = $1 ${historyCommunityClause}
         ORDER BY r.paid_at DESC
         LIMIT 50`,
        historyParams
      );

      if (scores.length === 0 && history.length === 0) {
        res.status(404).json({ data: null, error: 'No reputation found for this address' });
        return;
      }

      // Recompute the score for the requested scope so the response is fresh.
      let score: number;
      if (communityId) {
        const calc = await calculateReputationScore(db, communityId, address);
        score = calc.score;
      } else {
        const communityIds = Array.from(
          new Set([...scores.map((s) => s.community_id), ...history.map((h) => h.community_id)])
        );
        if (communityIds.length === 0) {
          score = NEUTRAL_SCORE;
        } else {
          const calcs = await Promise.all(
            communityIds.map((id) => calculateReputationScore(db, id, address))
          );
          // The same formula the per-community scores used, applied to the
          // summed counts so the aggregate never disagrees with its parts.
          score = computeReputationScore({
            totalLoans: calcs.reduce((acc, c) => acc + c.totalLoans, 0),
            onTimeRepayments: calcs.reduce((acc, c) => acc + c.onTimeRepayments, 0),
            defaults: calcs.reduce((acc, c) => acc + c.defaults, 0),
          });
        }
      }

      res.json({
        data: {
          address,
          score,
          communities: scores,
          history,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);
