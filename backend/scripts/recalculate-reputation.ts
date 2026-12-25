/**
 * One-off recalculation of `reputation_scores` with the unified reputation
 * formula (#1085).
 *
 * The job (`jobs/loanDefaults.ts`), the loan routes and the reputation API all
 * recompute scores from loan history now, so stored rows only drift for
 * members whose score was written before that change — including rows whose
 * counters counted cancelled or never-funded requests. Running this script
 * rewrites every stored row from the loans table: funded loans only, on time
 * only when fully repaid by `due_at`, and the neutral score for members with
 * no funded history.
 *
 * Usage:
 *   npm run recalc:reputation --prefix backend
 *   # or: cd backend && npx ts-node scripts/recalculate-reputation.ts
 *
 * Requires DATABASE_URL. Idempotent — safe to run more than once.
 */
import 'dotenv/config';
import { db } from '../src/db';
import { recalculateAllReputationScores } from '../src/services/reputation';

async function main(): Promise<void> {
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL is not set');
  }
  const count = await recalculateAllReputationScores(db);
  // eslint-disable-next-line no-console
  console.log(`Recalculated reputation scores for ${count} member/community row(s).`);
}

main()
  .then(() => db.end())
  .catch((error) => {
    // eslint-disable-next-line no-console
    console.error('Reputation recalculation failed:', error);
    process.exitCode = 1;
    return db.end();
  });
