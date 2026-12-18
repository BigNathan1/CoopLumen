import { NextFunction, Request, Response, Router } from 'express';
import { db } from '../../db';
import { requireAuth, requireRole } from '../middleware/auth';
import { validateParams, validateQuery } from '../middleware/validate';
import { reportParamsSchema, reportQuerySchema } from '../schemas/reports';

export const reportsRouter: Router = Router();

interface CommunityRow {
  id: string;
  name: string;
  asset_code: string;
}

interface MemberCountRow {
  role: string;
  count: number;
}

interface ActivityRow {
  action: string;
  count: number;
}

interface LoanSummaryRow {
  total_loans: number;
  active_loans: number;
  repaid_loans: number;
  defaulted_loans: number;
  total_disbursed: string;
  total_repaid: string;
}

interface PaymentSummaryRow {
  payment_count: number;
  payment_volume: string;
}

/** Default reporting window when `from` is omitted: the 30 days before `to`. */
const DEFAULT_WINDOW_DAYS = 30;

/**
 * GET /api/v1/reports/:communityId
 *
 * Treasurer summary report: membership by role, loan totals, payment volume
 * and audit-log activity by action for a reporting period. The period is
 * `from`..`to` (ISO 8601) and defaults to the 30 days ending now. Loan totals
 * are all-time, since outstanding exposure does not depend on the period.
 *
 * Restricted to community admins and treasurers.
 *
 * @route   GET /api/v1/reports/:communityId
 * @returns {200} { data: TreasurerReport }
 * @returns {400} ValidationErrorResponse - communityId is not a UUID or the period is malformed
 * @returns {401} ErrorResponse - Not authenticated
 * @returns {403} ErrorResponse - Caller is not an admin or treasurer of the community
 * @returns {404} ErrorResponse - Community does not exist
 */
reportsRouter.get(
  '/:communityId',
  requireAuth,
  validateParams(reportParamsSchema),
  requireRole(['admin', 'treasurer']),
  validateQuery(reportQuerySchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { communityId } = req.params as { communityId: string };
      const query = req.query as { from?: string; to?: string };

      const to = query.to ? new Date(query.to) : new Date();
      const from = query.from
        ? new Date(query.from)
        : new Date(to.getTime() - DEFAULT_WINDOW_DAYS * 24 * 60 * 60 * 1000);

      const [community] = await db.query<CommunityRow>(
        'SELECT id, name, asset_code FROM communities WHERE id = $1 AND deleted_at IS NULL',
        [communityId]
      );
      if (!community) {
        res.status(404).json({ data: null, error: 'Community not found' });
        return;
      }

      const period = [communityId, from.toISOString(), to.toISOString()];

      const [members, activity, [loans], [payments]] = await Promise.all([
        db.query<MemberCountRow>(
          `SELECT role, COUNT(*)::int AS count
             FROM members
            WHERE community_id = $1 AND deleted_at IS NULL
            GROUP BY role`,
          [communityId]
        ),
        db.query<ActivityRow>(
          `SELECT action, COUNT(*)::int AS count
             FROM transactions_log
            WHERE community_id = $1 AND created_at >= $2 AND created_at <= $3
            GROUP BY action
            ORDER BY action`,
          period
        ),
        db.query<LoanSummaryRow>(
          `SELECT
             COUNT(*)::int AS total_loans,
             COUNT(*) FILTER (WHERE status = 'active')::int AS active_loans,
             COUNT(*) FILTER (WHERE status = 'repaid')::int AS repaid_loans,
             COUNT(*) FILTER (WHERE status = 'defaulted')::int AS defaulted_loans,
             COALESCE(SUM(amount), 0)::text AS total_disbursed,
             COALESCE(SUM(amount_repaid), 0)::text AS total_repaid
           FROM loans
           WHERE community_id = $1`,
          [communityId]
        ),
        db.query<PaymentSummaryRow>(
          `SELECT COUNT(*)::int AS payment_count, COALESCE(SUM(amount), 0)::text AS payment_volume
             FROM payments
            WHERE community_id = $1 AND created_at >= $2 AND created_at <= $3`,
          period
        ),
      ]);

      const memberCounts: Record<string, number> = {};
      let totalMembers = 0;
      for (const row of members) {
        memberCounts[row.role] = row.count;
        totalMembers += row.count;
      }

      res.json({
        data: {
          community: { id: community.id, name: community.name, asset_code: community.asset_code },
          period: { from: from.toISOString(), to: to.toISOString() },
          members: { total: totalMembers, by_role: memberCounts },
          loans,
          payments,
          activity: activity.map((row) => ({ action: row.action, count: row.count })),
        },
      });
    } catch (err) {
      next(err);
    }
  }
);
