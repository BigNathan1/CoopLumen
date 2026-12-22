/**
 * Integration tests for the unified reputation formula (#1085).
 *
 * Each scenario inserts a real loan history and asserts both the computed
 * counts and the stored `reputation_scores` row, covering the rules the old
 * code got wrong: cancelled and never-funded loans are ignored, a loan is on
 * time only when fully repaid by `due_at`, and a late repayment is neither
 * on time nor a default.
 *
 * Requires DATABASE_URL (same convention as the other *.integration.test.ts
 * files); skipped otherwise.
 */
import request from 'supertest';
import { Pool } from 'pg';
import { Keypair } from '@stellar/stellar-sdk';
import app from '../../app';
import { db } from '../../db';
import { setupTestDatabase } from '../../testing/setup';
import { teardownTestSuite } from '../../testing/teardown';
import { calculateReputationScore, type ReputationCounts } from '../reputation';
import { detectLoanDefaults } from '../../jobs/loanDefaults';

const RUN_INTEGRATION = Boolean(process.env.DATABASE_URL);
const describeIntegration = RUN_INTEGRATION ? describe : describe.skip;

const HOUR_MS = 3_600_000;
const iso = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString();

type LoanFixture = {
  status: 'pending' | 'active' | 'repaid' | 'defaulted' | 'cancelled';
  dueAt?: string | null;
  closedAt?: string | null;
  /** Records an early partial repayment that did not save the loan. */
  partialRepayment?: boolean;
};

type Expected = ReputationCounts & { score: number };

describeIntegration('reputation scoring from loan history (integration)', () => {
  let pool: Pool;
  let communityId: string;
  const lender = Keypair.random().publicKey();

  beforeAll(async () => {
    pool = new Pool({ connectionString: process.env.DATABASE_URL });
    const { seeded } = await setupTestDatabase({ pool, seed: true });
    communityId = seeded?.eco.id ?? '';
  });

  afterAll(async () => {
    await teardownTestSuite({ pool, closePool: true });
    await db.end();
  });

  async function insertLoan(borrower: string, fixture: LoanFixture): Promise<void> {
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO loans
         (community_id, borrower_address, lender_address, amount, asset_code, status, due_at, closed_at)
       VALUES ($1, $2, $3, 100, 'TEST', $4, $5, $6)
       RETURNING id`,
      [
        communityId,
        borrower,
        lender,
        fixture.status,
        fixture.dueAt ?? null,
        fixture.closedAt ?? null,
      ]
    );
    if (fixture.partialRepayment) {
      await pool.query(
        `INSERT INTO loan_repayments (loan_id, payer_address, amount, paid_at)
         VALUES ($1, $2, 40, NOW())`,
        [rows[0].id, borrower]
      );
    }
  }

  const scenarios: { name: string; loans: LoanFixture[]; expected: Expected }[] = [
    {
      name: 'no loans → neutral score',
      loans: [],
      expected: { totalLoans: 0, onTimeRepayments: 0, defaults: 0, score: 50 },
    },
    {
      name: 'all on time → 100',
      loans: [{ status: 'repaid', dueAt: iso(HOUR_MS), closedAt: iso(-HOUR_MS) }],
      expected: { totalLoans: 1, onTimeRepayments: 1, defaults: 0, score: 100 },
    },
    {
      name: 'partial repayment then default',
      loans: [
        { status: 'defaulted', dueAt: iso(-24 * HOUR_MS), closedAt: null, partialRepayment: true },
      ],
      expected: { totalLoans: 1, onTimeRepayments: 0, defaults: 1, score: 0 },
    },
    {
      name: 'cancelled loan past its due date is ignored',
      loans: [{ status: 'cancelled', dueAt: iso(-24 * HOUR_MS) }],
      expected: { totalLoans: 0, onTimeRepayments: 0, defaults: 0, score: 50 },
    },
    {
      name: 'never-funded request past its due date is ignored',
      loans: [{ status: 'pending', dueAt: iso(-24 * HOUR_MS) }],
      expected: { totalLoans: 0, onTimeRepayments: 0, defaults: 0, score: 50 },
    },
    {
      name: 'late full repayment counts in total but is neither on time nor default',
      loans: [{ status: 'repaid', dueAt: iso(-24 * HOUR_MS), closedAt: iso(-HOUR_MS) }],
      expected: { totalLoans: 1, onTimeRepayments: 0, defaults: 0, score: 0 },
    },
    {
      name: 'funded, unpaid and past due → default',
      loans: [{ status: 'active', dueAt: iso(-HOUR_MS) }],
      expected: { totalLoans: 1, onTimeRepayments: 0, defaults: 1, score: 0 },
    },
  ];

  it.each(scenarios)('$name', async ({ loans, expected }) => {
    const borrower = Keypair.random().publicKey();
    for (const loan of loans) {
      await insertLoan(borrower, loan);
    }

    const computed = await calculateReputationScore(pool, communityId, borrower);
    expect(computed).toEqual({
      totalLoans: expected.totalLoans,
      onTimeRepayments: expected.onTimeRepayments,
      defaults: expected.defaults,
      score: expected.score,
    });

    const stored = await pool.query<{ score: string; total_loans: number }>(
      `SELECT score, total_loans FROM reputation_scores
       WHERE stellar_address = $1 AND community_id = $2`,
      [borrower, communityId]
    );
    expect(stored.rows).toHaveLength(1);
    expect(Number(stored.rows[0].score)).toBe(expected.score);
    expect(Number(stored.rows[0].total_loans)).toBe(expected.totalLoans);
  });

  it('the defaults job and the API produce the same score for the same history', async () => {
    const borrower = Keypair.random().publicKey();
    // Funded and past due, never repaid: the job will transition it to defaulted.
    await insertLoan(borrower, { status: 'active', dueAt: iso(-HOUR_MS) });

    const defaulted = await detectLoanDefaults();
    expect(defaulted.some((loan) => loan.borrower_address === borrower)).toBe(true);

    // Score as written by the job...
    const stored = await pool.query<{ score: string }>(
      `SELECT score FROM reputation_scores
       WHERE stellar_address = $1 AND community_id = $2`,
      [borrower, communityId]
    );
    expect(stored.rows).toHaveLength(1);
    const jobScore = Number(stored.rows[0].score);

    // ...must match what the API recomputes for the same history.
    const res = await request(app).get(
      `/api/v1/reputation/${borrower}?communityId=${communityId}`
    );
    expect(res.status).toBe(200);
    expect(Number(res.body.data.score)).toBe(jobScore);
    expect(jobScore).toBe(0);
  });
});
