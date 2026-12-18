import { db } from '../db';

export const COMMUNITY_HEALTH_WINDOW_DAYS = 30;

const ACTIVITY_TARGET_TRANSACTIONS_PER_MEMBER = 5;

const HEALTH_WEIGHTS = {
  activity: 0.3,
  repayment: 0.4,
  participation: 0.3,
} as const;

export interface CommunityHealthMetrics {
  score: number | null;
  activityScore: number | null;
  repaymentRate: number | null;
  participationRate: number | null;
  activeMembers: number;
  participatingMembers: number;
  recentTransactions: number;
  windowDays: number;
}

export interface CommunityHealthRawMetrics {
  activeMembers: number;
  participatingMembers: number;
  recentTransactions: number;
  repaidAmount: number;
  dueAmount: number;
}

interface CommunityHealthRow {
  active_members: number;
  participating_members: number;
  recent_transactions: number;
  repaid_amount: string;
  due_amount: string;
}

function percentage(value: number): number {
  return Math.round(Math.min(100, Math.max(0, value)));
}

/**
 * Calculates the community health score using available metrics.
 *
 * Activity: 30%
 * Repayment: 40%
 * Participation: 30%
 *
 * Missing repayment data is excluded from the weighted average
 * rather than treated as a zero score.
 */
export function calculateCommunityHealth(
  metrics: CommunityHealthRawMetrics
): CommunityHealthMetrics {
  const {
    activeMembers,
    participatingMembers,
    recentTransactions,
    repaidAmount,
    dueAmount,
  } = metrics;

  const activityScore =
    activeMembers > 0
      ? percentage(
          (recentTransactions /
            (activeMembers * ACTIVITY_TARGET_TRANSACTIONS_PER_MEMBER)) *
            100
        )
      : null;

  const participationRate =
    activeMembers > 0
      ? percentage((participatingMembers / activeMembers) * 100)
      : null;

  const repaymentRate =
    dueAmount > 0
      ? percentage((repaidAmount / dueAmount) * 100)
      : null;

  const availableMetrics = [
    {
      value: activityScore,
      weight: HEALTH_WEIGHTS.activity,
    },
    {
      value: repaymentRate,
      weight: HEALTH_WEIGHTS.repayment,
    },
    {
      value: participationRate,
      weight: HEALTH_WEIGHTS.participation,
    },
  ].filter(
    (metric): metric is { value: number; weight: number } =>
      metric.value !== null
  );

  const totalWeight = availableMetrics.reduce(
    (total, metric) => total + metric.weight,
    0
  );

  const score =
    totalWeight > 0
      ? Math.round(
          availableMetrics.reduce(
            (total, metric) => total + metric.value * metric.weight,
            0
          ) / totalWeight
        )
      : null;

  return {
    score,
    activityScore,
    repaymentRate,
    participationRate,
    activeMembers,
    participatingMembers,
    recentTransactions,
    windowDays: COMMUNITY_HEALTH_WINDOW_DAYS,
  };
}

/**
 * Retrieves the data needed to calculate community health.
 *
 * Only active members and transactions from the previous
 * 30 days contribute to activity and participation.
 *
 * Repayment performance considers loans whose due dates
 * have already passed.
 */
export async function getCommunityHealth(
  communityId: string
): Promise<CommunityHealthMetrics | null> {
  const rows = await db.query<CommunityHealthRow>(
    `
      SELECT
        (
          SELECT COUNT(*)::int
          FROM members m
          WHERE m.community_id = c.id
            AND m.deleted_at IS NULL
        ) AS active_members,

        (
          SELECT COUNT(*)::int
          FROM transactions_log tl
          WHERE tl.community_id = c.id
            AND tl.created_at >=
              NOW() - ($2::int * INTERVAL '1 day')
        ) AS recent_transactions,

        (
          SELECT COUNT(DISTINCT tl.actor_address)::int
          FROM transactions_log tl
          INNER JOIN members m
            ON m.community_id = tl.community_id
            AND m.stellar_address = tl.actor_address
            AND m.deleted_at IS NULL
          WHERE tl.community_id = c.id
            AND tl.created_at >=
              NOW() - ($2::int * INTERVAL '1 day')
        ) AS participating_members,

        COALESCE(
          (
            SELECT SUM(LEAST(l.amount_repaid, l.amount))
            FROM loans l
            WHERE l.community_id = c.id
              AND l.due_at IS NOT NULL
              AND l.due_at <= NOW()
              AND l.status NOT IN ('pending', 'cancelled')
          ),
          0
        )::text AS repaid_amount,

        COALESCE(
          (
            SELECT SUM(l.amount)
            FROM loans l
            WHERE l.community_id = c.id
              AND l.due_at IS NOT NULL
              AND l.due_at <= NOW()
              AND l.status NOT IN ('pending', 'cancelled')
          ),
          0
        )::text AS due_amount

      FROM communities c
      WHERE c.id = $1
        AND c.deleted_at IS NULL
    `,
    [communityId, COMMUNITY_HEALTH_WINDOW_DAYS]
  );

  const row = rows[0];

  if (!row) {
    return null;
  }

  return calculateCommunityHealth({
    activeMembers: Number(row.active_members),
    participatingMembers: Number(row.participating_members),
    recentTransactions: Number(row.recent_transactions),
    repaidAmount: Number(row.repaid_amount),
    dueAmount: Number(row.due_amount),
  });
}
