/**
 * Single source of truth for the member reputation score (#1085).
 *
 * Previously three code paths wrote `reputation_scores.score` with two
 * different formulas: `jobs/loanDefaults.ts` and `routes/loans.ts` used a
 * smoothed ratio while `routes/reputation.ts` used a plain ratio, and the
 * plain ratio counted cancelled and never-funded requests as defaults and
 * treated a single early partial repayment as "on time". Every writer now
 * goes through {@link calculateReputationScore} so a member gets the same
 * score no matter which path ran last.
 *
 * The rules, also documented in docs/lending.md:
 *  - Only funded loans count (`active`, `overdue`, `repaid`, `defaulted`).
 *    `pending` requests that were never funded and `cancelled` loans are
 *    ignored entirely.
 *  - A loan is on time only when it was fully repaid on or before `due_at`
 *    (status `repaid` with `closed_at <= due_at`; a loan with no due date
 *    cannot be late).
 *  - A loan counts as a default when it was marked `defaulted`, or when it
 *    is still funded and past `due_at` without being repaid.
 *  - A loan fully repaid after `due_at` counts toward `total_loans` but is
 *    neither on time nor a default.
 *  - A member with no funded loans holds the neutral score of 50.
 */

/** Score used for members with no funded loan history. */
export const NEUTRAL_SCORE = 50;

/** Loan statuses that represent money that actually moved to a borrower. */
const FUNDED_STATUSES = ['active', 'overdue', 'repaid', 'defaulted'] as const;

export interface ReputationCounts {
  totalLoans: number;
  onTimeRepayments: number;
  defaults: number;
}

export interface ReputationCalculation extends ReputationCounts {
  score: number;
}

/**
 * The one reputation formula: on-time repayments over funded loans, as a
 * percentage rounded to 2 decimals, or the neutral 50 with no history.
 */
export function computeReputationScore(counts: ReputationCounts): number {
  if (counts.totalLoans === 0) return NEUTRAL_SCORE;
  return Math.round((counts.onTimeRepayments / counts.totalLoans) * 100 * 100) / 100;
}

/**
 * Anything that can run SQL: the shared pool (`db.query` resolves to a rows
 * array) or a transaction client (`PoolClient.query` resolves to a result
 * object). Both shapes are normalised to a rows array here.
 */
export interface ReputationClient {
  query(text: string, params?: unknown[]): Promise<unknown>;
}

async function queryRows<T extends object>(
  client: ReputationClient,
  text: string,
  params?: unknown[]
): Promise<T[]> {
  const result = (await client.query(text, params)) as T[] | { rows?: T[] } | undefined;
  if (Array.isArray(result)) return result;
  return result?.rows ?? [];
}

const COUNTS_SQL = `SELECT
       COUNT(*)::int AS total_loans,
       COUNT(*) FILTER (
         WHERE l.status = 'repaid'
           AND l.closed_at IS NOT NULL
           AND (l.due_at IS NULL OR l.closed_at <= l.due_at)
       )::int AS on_time_repayments,
       COUNT(*) FILTER (
         WHERE l.status = 'defaulted'
            OR (l.due_at IS NOT NULL AND l.due_at < NOW() AND l.status IN ('active', 'overdue'))
       )::int AS defaults
     FROM loans l
     WHERE l.borrower_address = $1
       AND l.community_id = $2
       AND l.status = ANY($3)`;

const UPSERT_SQL = `INSERT INTO reputation_scores
       (stellar_address, community_id, score, total_loans, on_time_repayments, defaults, last_calculated_at)
     VALUES ($1, $2, $3, $4, $5, $6, NOW())
     ON CONFLICT (stellar_address, community_id) DO UPDATE SET
       score = EXCLUDED.score,
       total_loans = EXCLUDED.total_loans,
       on_time_repayments = EXCLUDED.on_time_repayments,
       defaults = EXCLUDED.defaults,
       last_calculated_at = NOW(),
       updated_at = NOW()`;

/**
 * Recomputes a member's counts from the `loans` table, applies
 * {@link computeReputationScore} and upserts the result into
 * `reputation_scores`. Safe to call inside a transaction — the counts are
 * derived from the loan rows as they exist on that connection, so a caller
 * sees the effect of its own uncommitted updates.
 */
export async function calculateReputationScore(
  client: ReputationClient,
  communityId: string,
  address: string
): Promise<ReputationCalculation> {
  const [counts] = await queryRows<{
    total_loans: number;
    on_time_repayments: number;
    defaults: number;
  }>(client, COUNTS_SQL, [address, communityId, FUNDED_STATUSES]);

  const totalLoans = Number(counts?.total_loans ?? 0);
  const onTimeRepayments = Number(counts?.on_time_repayments ?? 0);
  const defaults = Number(counts?.defaults ?? 0);
  const score = computeReputationScore({ totalLoans, onTimeRepayments, defaults });

  await queryRows(client, UPSERT_SQL, [
    address,
    communityId,
    score,
    totalLoans,
    onTimeRepayments,
    defaults,
  ]);

  return { score, totalLoans, onTimeRepayments, defaults };
}

/**
 * One-off recalculation over every (member, community) pair that either has a
 * stored score or loan history — including stale rows whose loans were
 * cancelled or never funded, which are reset to the neutral score. Used by
 * `npm run db:recalc-reputation` to bring existing rows in line with the
 * unified formula (#1085).
 *
 * Returns the number of rows recalculated.
 */
export async function recalculateAllReputationScores(client: ReputationClient): Promise<number> {
  const pairs = await queryRows<{ stellar_address: string; community_id: string }>(
    client,
    `SELECT stellar_address, community_id FROM reputation_scores
     UNION
     SELECT borrower_address AS stellar_address, community_id FROM loans`
  );

  for (const pair of pairs) {
    await calculateReputationScore(client, pair.community_id, pair.stellar_address);
  }
  return pairs.length;
}
