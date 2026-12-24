import { Router, Request, Response, NextFunction } from 'express';
import { PoolClient } from 'pg';
import { Horizon } from '@stellar/stellar-sdk';
import { db } from '../../db';
import { StellarService } from '../../contracts/stellar';
import { parsePagination, pageMeta, parseSort, queryString } from '../utils/http';
import { validateBody } from '../middleware/validate';
import { requireAuth } from '../middleware/auth';
import { writeLimiter } from '../middleware/rateLimit';
import {
  createLoanSchema,
  fundLoanSchema,
  loanParamsSchema,
  disburseLoanSchema,
  repayLoanSchema,
  defaultLoanSchema,
  loanRequestSchema,
  listLoansParamsSchema,
  listLoansQuerySchema,
  borrowerAddressParamSchema,
  borrowerLoansQuerySchema,
} from '../schemas/loan';
import { detectLoanDefaults } from '../../jobs/loanDefaults';
import { validateParams, validateQuery } from '../middleware/validate';
import { Asset, Keypair } from '@stellar/stellar-sdk';
import { createLoanEscrow } from '../../contracts/claimableBalance';
import { mapHorizonError } from '../utils/horizonError';
import { recordAudit } from '../utils/audit';

export const loanRouter: Router = Router();

interface Loan {
  id: string;
  community_id: string;
  borrower_address: string;
  lender_address: string;
  amount: string;
  amount_repaid: string;
  interest_rate: string;
  asset_code: string;
  asset_issuer: string | null;
  purpose: string | null;
  status: string;
  due_at: string | null;
  disbursed_at: string | null;
  closed_at: string | null;
  created_at: string;
  updated_at: string;
  /** Members' per-community display names; null when unset (clients fall back to the address). */
  borrower_name?: string | null;
  lender_name?: string | null;
}

/**
 * Read-side loan query that also resolves each party's per-community display
 * name. Correlated subselects keep it to one row per loan and one round trip.
 * Callers append their own `WHERE`, which refers to unqualified `loans` columns.
 */
const LOAN_WITH_NAMES_SELECT = `SELECT l.*,
  (SELECT m.display_name FROM members m
    WHERE m.community_id = l.community_id
      AND m.stellar_address = l.borrower_address
      AND m.deleted_at IS NULL) AS borrower_name,
  (SELECT m.display_name FROM members m
    WHERE m.community_id = l.community_id
      AND m.stellar_address = l.lender_address
      AND m.deleted_at IS NULL) AS lender_name
  FROM loans l`;

interface LoanRepayment {
  id: string;
  loan_id: string;
  payer_address: string;
  amount: string;
  stellar_tx_hash: string | null;
  paid_at: string;
  metadata: Record<string, unknown>;
}

interface LoanEvent {
  id: string;
  loan_id: string;
  event_type: string;
  amount: string | null;
  payment_id: string | null;
  note: string | null;
  created_at: string;
}

const VALID_STATUS = ['pending', 'active', 'repaid', 'defaulted', 'cancelled'];

/**
 * Total amount a borrower must repay: principal plus flat interest. Interest is
 * a percent of principal (`interest_rate` of 5 => 5%). Missing/zero rate leaves
 * the total equal to the principal, so pre-interest loans are unaffected.
 */
function totalDue(loan: Pick<Loan, 'amount' | 'interest_rate'>): number {
  const rate = Number(loan.interest_rate ?? 0);
  return Number(loan.amount) * (1 + rate / 100);
}

/**
 * Enriches a raw loan row with its `total_due` (principal + interest) and
 * `outstanding` (total due − amount repaid) balances, so every loan response —
 * list and detail alike — carries the same server-computed figures and the
 * frontend never has to re-derive them.
 */
function withTotals(loan: Loan): Loan & { total_due: string; outstanding: string } {
  const due = totalDue(loan);
  return {
    ...loan,
    total_due: due.toFixed(7),
    outstanding: (due - Number(loan.amount_repaid)).toFixed(7),
  };
}

/**
 * Upserts a borrower's reputation row and recomputes their score from their
 * on-time-repayment and default counts using a smoothed success ratio (so a
 * member with no history sits near the neutral midpoint rather than 0 or 100).
 */
async function bumpReputation(
  client: PoolClient,
  communityId: string,
  address: string,
  field: 'total_loans' | 'on_time_repayments' | 'defaults'
): Promise<void> {
  const {
    rows: [row],
  } = await client.query<{ on_time_repayments: number; defaults: number }>(
    `INSERT INTO reputation_scores (stellar_address, community_id, ${field})
     VALUES ($1, $2, 1)
     ON CONFLICT (stellar_address, community_id)
     DO UPDATE SET ${field} = reputation_scores.${field} + 1
     RETURNING on_time_repayments, defaults`,
    [address, communityId]
  );

  const onTime = Number(row.on_time_repayments);
  const defaults = Number(row.defaults);
  const score = Math.round(((100 * (onTime + 1)) / (onTime + defaults + 2)) * 100) / 100;

  await client.query(
    `UPDATE reputation_scores
     SET score = $1, last_calculated_at = NOW()
     WHERE stellar_address = $2 AND community_id = $3`,
    [score, address, communityId]
  );
}

/**
 * GET /api/v1/loans
 * Paginated, filterable list of loans.
 * Query: page, limit, communityId, borrower, lender, status,
 *        sortBy (created_at|amount|due_at|updated_at), order (asc|desc)
 */
loanRouter.get('/', async (req, res, next) => {
  try {
    const pagination = parsePagination(req);
    const { sortBy, order } = parseSort(
      req,
      ['created_at', 'amount', 'due_at', 'updated_at'],
      'created_at'
    );

    const clauses: string[] = [];
    const params: unknown[] = [];
    const filters: Record<string, string> = {
      community_id: queryString(req.query.communityId).trim(),
      borrower_address: queryString(req.query.borrower).trim(),
      lender_address: queryString(req.query.lender).trim(),
    };
    for (const [column, value] of Object.entries(filters)) {
      if (value) {
        params.push(value);
        clauses.push(`${column} = $${params.length}`);
      }
    }
    const status = queryString(req.query.status).trim();
    if (status && VALID_STATUS.includes(status)) {
      params.push(status);
      clauses.push(`status = $${params.length}`);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';

    const [{ count }] = await db.query<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM loans ${where}`,
      params
    );

    const listParams = [...params, pagination.limit, pagination.offset];
    const loans = await db.query<Loan>(
      `${LOAN_WITH_NAMES_SELECT} ${where}
       ORDER BY ${sortBy} ${order}
       LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
      listParams
    );

    res.json({ data: loans.map(withTotals), meta: pageMeta(count, pagination) });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/v1/loans/borrower/:address
 * All loans for a borrower address, newest first. Registered before the
 * `/:id` routes so `borrower` is never captured as a loan id.
 */
loanRouter.get('/borrower/:address', async (req, res, next) => {
  try {
    const params = borrowerAddressParamSchema.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ data: null, error: 'Invalid borrower address' });
      return;
    }
    const query = borrowerLoansQuerySchema.safeParse(req.query);
    if (!query.success) {
      res.status(400).json({ data: null, error: 'Invalid pagination parameters' });
      return;
    }
    const { page = 1, limit = 20 } = query.data;
    const offset = (page - 1) * limit;

    const [{ count }] = await db.query<{ count: number }>(
      'SELECT COUNT(*)::int AS count FROM loans WHERE borrower_address = $1',
      [params.data.address]
    );

    const loans = await db.query<Loan>(
      `${LOAN_WITH_NAMES_SELECT}
       WHERE borrower_address = $1
       ORDER BY created_at DESC
       LIMIT $2 OFFSET $3`,
      [params.data.address, limit, offset]
    );

    res.json({
      data: loans.map(withTotals),
      meta: { total: count, page, limit },
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/v1/loans/:communityId
 * Lists a community's loans grouped by status bucket. `status` may be
 * `active`, `pending`, or `closed` (repaid/defaulted/cancelled); omitting it
 * returns every loan in the community. Mounted before `GET /:id` so the
 * `:communityId` segment is not shadowed by the single-loan route.
 */
/**
 * GET /api/v1/loans/:id
 * Single loan with its full event history and repayment history.
 * If no loan matches the ID, falls through to the community loans route.
 */
loanRouter.get(
  '/:id',
  validateParams(loanParamsSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const [loan] = await db.query<Loan>(`${LOAN_WITH_NAMES_SELECT} WHERE id = $1`, [
        req.params.id,
      ]);
      if (!loan) {
        return next();
      }
      const events = await db.query<LoanEvent>(
        'SELECT * FROM loan_events WHERE loan_id = $1 ORDER BY created_at',
        [loan.id]
      );
      const repayments = await db.query<LoanRepayment>(
        'SELECT * FROM loan_repayments WHERE loan_id = $1 ORDER BY paid_at DESC',
        [loan.id]
      );
      res.json({ data: { ...withTotals(loan), events, repayments } });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * GET /api/v1/loans/:communityId
 * Lists a community's loans grouped by status bucket. `status` may be
 * `active`, `pending`, or `closed` (repaid/defaulted/cancelled); omitting it
 * returns every loan in the community.
 */
loanRouter.get(
  '/community/:communityId',
  validateParams(listLoansParamsSchema),
  validateQuery(listLoansQuerySchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { communityId } = req.params;
      const { status } = req.query as { status?: 'active' | 'pending' | 'closed' };
      const pagination = parsePagination(req);

      const clauses: string[] = ['community_id = $1'];
      const params: unknown[] = [communityId];

      if (status === 'active') {
        clauses.push(`status = 'active'`);
      } else if (status === 'pending') {
        clauses.push(`status = 'pending'`);
      } else if (status === 'closed') {
        clauses.push(`status IN ('repaid', 'defaulted', 'cancelled')`);
      }
      const where = `WHERE ${clauses.join(' AND ')}`;

      const countResult = await db.query<{ count: number }>(
        `SELECT COUNT(*)::int AS count FROM loans ${where}`,
        params
      );
      const count = countResult[0]?.count ?? 0;

      if (Number(count) === 0) {
        const [community] = await db.query<{ id: string }>(
          'SELECT id FROM communities WHERE id = $1 AND deleted_at IS NULL',
          [communityId]
        );
        if (!community) {
          res.status(404).json({ data: null, error: 'Loan not found' });
          return;
        }
      }

      const listParams = [...params, pagination.limit, pagination.offset];
      const loans = await db.query<Loan>(
        `${LOAN_WITH_NAMES_SELECT} ${where}
         ORDER BY created_at DESC
         LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
        listParams
      );

      res.json({ data: loans.map(withTotals), meta: pageMeta(count, pagination) });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * GET /api/v1/loans/:id/events
 * Chronological event log for a single loan.
 */
loanRouter.get(
  '/:id/events',
  validateParams(loanParamsSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const pagination = parsePagination(req);

      const [{ count }] = await db.query<{ count: number }>(
        'SELECT COUNT(*)::int AS count FROM loan_events WHERE loan_id = $1',
        [req.params.id]
      );

      const events = await db.query<LoanEvent>(
        'SELECT * FROM loan_events WHERE loan_id = $1 ORDER BY created_at LIMIT $2 OFFSET $3',
        [req.params.id, pagination.limit, pagination.offset]
      );
      res.json({ data: events, meta: pageMeta(count, pagination) });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/v1/loans/request
 * Lets an active member request a loan from the community pool. The borrower is
 * derived from the authenticated session and the lender/asset from the
 * community, so callers cannot request funds on behalf of another address or
 * redirect the request to an arbitrary lender.
 *
 * Loan-to-value (LTV) limit enforcement: the maximum loan amount is determined
 * by the borrower's community token holdings multiplied by the community's
 * configured LTV limit (stored in community_settings.ltvLimit, default 0.5).
 */
loanRouter.post(
  '/request',
  requireAuth,
  writeLimiter,
  validateBody(loanRequestSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { communityId, amount, purpose, dueAt, interestRate } = req.body as {
        communityId: string;
        amount: string;
        purpose?: string;
        dueAt: Date;
        interestRate?: number;
      };
      const borrowerAddress = req.auth!.address;

      const [community] = await db.query<{
        issuer_public_key: string;
        asset_code: string;
        asset_issuer: string;
      }>(
        `SELECT c.issuer_public_key, c.asset_code, c.asset_issuer
         FROM communities c
         JOIN members m ON m.community_id = c.id
         WHERE c.id = $1
           AND c.deleted_at IS NULL
           AND m.stellar_address = $2
           AND m.deleted_at IS NULL`,
        [communityId, borrowerAddress]
      );

      if (!community) {
        res.status(403).json({
          data: null,
          error: 'An active community membership is required to request a pool loan',
        });
        return;
      }

      // Enforce loan-to-value (LTV) limit based on community token holdings
      const [settingsRow] = await db.query<{ settings: Record<string, unknown> }>(
        'SELECT settings FROM community_settings WHERE community_id = $1',
        [communityId]
      );
      const ltvLimit = (settingsRow?.settings?.ltvLimit as number) ?? 0.5;

      // Fetch borrower's token balance from Stellar
      let tokenBalance = 0;
      try {
        const balances = await StellarService.getAccountBalance(borrowerAddress);
        const tokenBalanceLine = balances.find(
          (
            b
          ): b is
            | Horizon.HorizonApi.BalanceLineAsset<'credit_alphanum4'>
            | Horizon.HorizonApi.BalanceLineAsset<'credit_alphanum12'> =>
            'asset_code' in b &&
            'asset_issuer' in b &&
            b.asset_code === community.asset_code &&
            b.asset_issuer === community.asset_issuer
        );
        if (tokenBalanceLine) {
          tokenBalance = Number(tokenBalanceLine.balance);
        }
      } catch (err) {
        // If Horizon is unavailable, we fail closed for safety
        const mapped = mapHorizonError(err);
        if (mapped.status === 502) {
          res.status(502).json({
            data: null,
            error: 'Unable to verify token balance. Please try again later.',
          });
          return;
        }
        // For other errors, log and continue with 0 balance (conservative)
      }

      const maxLoanAmount = tokenBalance * ltvLimit;
      const requestedAmount = Number(amount);

      if (requestedAmount > maxLoanAmount + 1e-7) {
        res.status(400).json({
          data: null,
          error: 'Loan request exceeds loan-to-value limit',
          meta: {
            requestedAmount: requestedAmount.toFixed(7),
            maxLoanAmount: maxLoanAmount.toFixed(7),
            tokenBalance: tokenBalance.toFixed(7),
            ltvLimit,
          },
        });
        return;
      }

      const loan = await db.transaction(async (client) => {
        const {
          rows: [created],
        } = await client.query<Loan>(
          `INSERT INTO loans
             (community_id, borrower_address, lender_address, amount, asset_code,
              asset_issuer, purpose, due_at, interest_rate)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           RETURNING *`,
          [
            communityId,
            borrowerAddress,
            community.issuer_public_key,
            amount,
            community.asset_code,
            community.asset_issuer,
            purpose ?? null,
            dueAt,
            interestRate ?? 0,
          ]
        );
        await client.query(
          `INSERT INTO loan_events (loan_id, event_type, amount, note)
           VALUES ($1, 'created', $2, $3)`,
          [created.id, amount, purpose ?? null]
        );
        await client.query(
          `INSERT INTO transactions_log (community_id, actor_address, action, metadata)
           VALUES ($1, $2, 'loan_created', $3)`,
          [
            communityId,
            borrowerAddress,
            JSON.stringify({ loan_id: created.id, amount, source: 'community_pool' }),
          ]
        );
        await client.query(
          `INSERT INTO notifications
             (stellar_address, community_id, type, title, body, metadata)
           VALUES ($1, $2, 'loan_request', 'New community pool loan request', $3, $4)`,
          [
            community.issuer_public_key,
            communityId,
            purpose ?? null,
            JSON.stringify({ loan_id: created.id, borrower_address: borrowerAddress, amount }),
          ]
        );
        await bumpReputation(client, communityId, borrowerAddress, 'total_loans');
        return created;
      });

      res.status(201).json({ data: withTotals(loan), error: null });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/v1/loans
 * Records a new loan request (status `pending`), seeds a `created` loan event,
 * an audit entry, and the borrower's loan tally.
 */
loanRouter.post(
  '/',
  requireAuth,
  writeLimiter,
  validateBody(createLoanSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const {
        communityId,
        borrowerAddress,
        lenderAddress,
        amount,
        assetCode,
        assetIssuer,
        purpose,
        dueAt,
        interestRate,
      } = req.body as {
        communityId: string;
        borrowerAddress: string;
        lenderAddress: string;
        amount: string;
        assetCode: string;
        assetIssuer?: string;
        purpose?: string;
        dueAt?: Date;
        interestRate?: number;
      };

      if (req.auth!.address !== borrowerAddress && req.auth!.address !== lenderAddress) {
        res.status(403).json({
          data: null,
          error: 'You must be the borrower or lender to request this loan',
        });
        return;
      }

      const [community] = await db.query<{ id: string }>(
        'SELECT id FROM communities WHERE id = $1 AND deleted_at IS NULL',
        [communityId]
      );
      if (!community) {
        res.status(404).json({ data: null, error: 'Community not found' });
        return;
      }

      const loan = await db.transaction(async (client) => {
        const {
          rows: [created],
        } = await client.query<Loan>(
          `INSERT INTO loans
             (community_id, borrower_address, lender_address, amount, asset_code, asset_issuer, purpose, due_at, interest_rate)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           RETURNING *`,
          [
            communityId,
            borrowerAddress,
            lenderAddress,
            amount,
            assetCode,
            assetIssuer ?? null,
            purpose ?? null,
            dueAt ?? null,
            interestRate ?? 0,
          ]
        );
        await client.query(
          `INSERT INTO loan_events (loan_id, event_type, amount, note)
           VALUES ($1, 'created', $2, $3)`,
          [created.id, amount, purpose ?? null]
        );
        await client.query(
          `INSERT INTO transactions_log (community_id, actor_address, action, metadata)
           VALUES ($1, $2, 'loan_created', $3)`,
          [
            communityId,
            lenderAddress,
            JSON.stringify({ loan_id: created.id, amount, asset_code: assetCode }),
          ]
        );
        await bumpReputation(client, communityId, borrowerAddress, 'total_loans');
        return created;
      });

      res.status(201).json({ data: loan });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/v1/loans/:id/fund
 * Lender(s) fund a loan request.
 */
loanRouter.post(
  '/:id/fund',
  requireAuth,
  writeLimiter,
  validateParams(loanParamsSchema),
  validateBody(fundLoanSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const {
        amount: fundAmount,
        stellarTxHash,
        note,
      } = req.body as {
        amount?: string;
        stellarTxHash?: string;
        note?: string;
      };
      const lenderAddress = req.auth!.address;

      const [loan] = await db.query<Loan>('SELECT * FROM loans WHERE id = $1', [req.params.id]);
      if (!loan) {
        res.status(404).json({ data: null, error: 'Loan not found' });
        return;
      }
      if (req.auth!.address === loan.borrower_address) {
        res.status(403).json({ data: null, error: 'Borrower cannot fund their own loan' });
        return;
      }
      if (loan.status !== 'pending') {
        res
          .status(409)
          .json({ data: null, error: `Cannot fund a loan in status "${loan.status}"` });
        return;
      }
      if (fundAmount && Number(fundAmount) > Number(loan.amount)) {
        res.status(400).json({ data: null, error: 'Funding amount exceeds loan amount' });
        return;
      }

      let notFound = false;
      let conflictStatus: string | null = null;

      const updated = await db.transaction(async (client) => {
        const [locked] = (
          await client.query<Loan>('SELECT * FROM loans WHERE id = $1 FOR UPDATE', [req.params.id])
        ).rows;
        if (!locked) {
          notFound = true;
          return null;
        }
        if (locked.status !== 'pending') {
          conflictStatus = locked.status;
          return null;
        }

        const {
          rows: [row],
        } = await client.query<Loan>(
          `UPDATE loans
           SET status = 'active',
               lender_address = $2,
               disbursed_at = NOW()
           WHERE id = $1
           RETURNING *`,
          [locked.id, lenderAddress]
        );
        await client.query(
          `INSERT INTO loan_events (loan_id, event_type, amount, note)
           VALUES ($1, 'disbursed', $2, $3)`,
          [locked.id, locked.amount, note ?? 'Loan funded by lender']
        );
        await client.query(
          `INSERT INTO transactions_log (community_id, actor_address, action, stellar_tx_hash, metadata)
           VALUES ($1, $2, 'loan_funded', $3, $4)`,
          [
            locked.community_id,
            lenderAddress,
            stellarTxHash ?? null,
            JSON.stringify({ loan_id: locked.id, amount: locked.amount, note: note ?? null }),
          ]
        );
        await client.query(
          `INSERT INTO notifications (stellar_address, community_id, type, title, body, metadata)
           VALUES ($1, $2, 'loan_funded', 'Loan funded', $3, $4)`,
          [
            locked.borrower_address,
            locked.community_id,
            `Your loan of ${locked.amount} ${locked.asset_code} has been funded`,
            JSON.stringify({
              loan_id: locked.id,
              lender_address: lenderAddress,
              amount: locked.amount,
            }),
          ]
        );
        return row;
      });

      if (notFound) {
        res.status(404).json({ data: null, error: 'Loan not found' });
        return;
      }
      if (conflictStatus) {
        res.status(409).json({
          data: null,
          error: `Cannot fund a loan in status "${String(conflictStatus)}"`,
        });
        return;
      }

      res.status(200).json({ data: withTotals(updated!) });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/v1/loans/:id/disburse
 * Transitions a `pending` loan to `active` once funds have been sent.
 */
loanRouter.post(
  '/:id/disburse',
  requireAuth,
  writeLimiter,
  validateParams(loanParamsSchema),
  validateBody(disburseLoanSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { stellarTxHash, note } = req.body as { stellarTxHash?: string; note?: string };

      const [loan] = await db.query<Loan>('SELECT * FROM loans WHERE id = $1', [req.params.id]);
      if (!loan) {
        res.status(404).json({ data: null, error: 'Loan not found' });
        return;
      }
      if (req.auth!.address !== loan.lender_address) {
        res.status(403).json({ data: null, error: 'Only the lender can disburse this loan' });
        return;
      }
      if (loan.status !== 'pending') {
        res
          .status(409)
          .json({ data: null, error: `Cannot disburse a loan in status "${loan.status}"` });
        return;
      }
      let notFound = false;
      let conflictStatus: string | null = null;

      // Lock the lender's funds in a claimable balance the borrower can claim
      // once the loan is active. Horizon failures are mapped to actionable
      // messages rather than surfaced raw.
      let escrowBalanceId: string;
      try {
        const escrowSourceSecret = process.env.ESCROW_SOURCE_SECRET;
        if (!escrowSourceSecret) {
          throw new Error('ESCROW_SOURCE_SECRET is not configured');
        }
        const escrow = await createLoanEscrow({
          asset: loan.asset_issuer ? new Asset(loan.asset_code, loan.asset_issuer) : Asset.native(),
          amount: loan.amount,
          borrowerPublicKey: loan.borrower_address,
          dueDate: loan.due_at ?? new Date(),
          sourceKeypair: Keypair.fromSecret(escrowSourceSecret),
        });
        escrowBalanceId = escrow.balanceId;
      } catch (err) {
        const mapped = mapHorizonError(err);
        res.status(mapped.status).json({ data: null, error: mapped.message });
        return;
      }

      const updated = await db.transaction(async (client) => {
        const [loan] = (
          await client.query<Loan>('SELECT * FROM loans WHERE id = $1 FOR UPDATE', [req.params.id])
        ).rows;
        if (!loan) {
          notFound = true;
          return null;
        }
        if (loan.status !== 'pending') {
          conflictStatus = loan.status;
          return null;
        }

        const {
          rows: [row],
        } = await client.query<Loan>(
          `UPDATE loans
           SET status = 'active', disbursed_at = NOW(), escrow_balance_id = $2
           WHERE id = $1
           RETURNING *`,
          [loan.id, escrowBalanceId]
        );
        await client.query(
          `INSERT INTO loan_events (loan_id, event_type, amount, note)
           VALUES ($1, 'disbursed', $2, $3)`,
          [loan.id, loan.amount, note ?? null]
        );
        await client.query(
          `INSERT INTO transactions_log (community_id, actor_address, action, stellar_tx_hash, metadata)
           VALUES ($1, $2, 'loan_disbursed', $3, $4)`,
          [
            loan.community_id,
            loan.lender_address,
            stellarTxHash ?? null,
            JSON.stringify({ loan_id: loan.id, amount: loan.amount }),
          ]
        );
        return row;
      });

      if (notFound) {
        res.status(404).json({ data: null, error: 'Loan not found' });
        return;
      }
      if (conflictStatus) {
        res.status(409).json({
          data: null,
          error: `Cannot disburse a loan in status "${String(conflictStatus)}"`,
        });
        return;
      }

      res.json({ data: withTotals(updated!) });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/v1/loans/:id/repay
 * Records a (partial or full) repayment. When the outstanding balance reaches
 * zero the loan is marked `repaid` and the borrower's on-time tally increases.
 */
loanRouter.post(
  '/:id/repay',
  requireAuth,
  writeLimiter,
  validateParams(loanParamsSchema),
  validateBody(repayLoanSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { amount, paymentId, note } = req.body as {
        amount: string;
        paymentId?: string;
        note?: string;
      };

      const [loan] = await db.query<Loan>('SELECT * FROM loans WHERE id = $1', [req.params.id]);
      if (!loan) {
        res.status(404).json({ data: null, error: 'Loan not found' });
        return;
      }
      if (req.auth!.address !== loan.borrower_address) {
        res.status(403).json({ data: null, error: 'Only the borrower can repay this loan' });
        return;
      }
      if (loan.status !== 'active') {
        res
          .status(409)
          .json({ data: null, error: `Cannot repay a loan in status "${loan.status}"` });
        return;
      }
      let notFound = false;
      let conflictStatus: string | null = null;
      let exceedsOutstanding: number | null = null;

      const updated = await db.transaction(async (client) => {
        const [loan] = (
          await client.query<Loan>('SELECT * FROM loans WHERE id = $1 FOR UPDATE', [req.params.id])
        ).rows;
        if (!loan) {
          notFound = true;
          return null;
        }
        if (loan.status !== 'active') {
          conflictStatus = loan.status;
          return null;
        }

        const due = totalDue(loan);
        const outstanding = due - Number(loan.amount_repaid);
        if (Number(amount) > outstanding + 1e-7) {
          exceedsOutstanding = outstanding;
          return null;
        }

        const newRepaid = Number(loan.amount_repaid) + Number(amount);
        const fullyRepaid = newRepaid >= due - 1e-7;

        const {
          rows: [row],
        } = await client.query<Loan>(
          `UPDATE loans
           SET amount_repaid = $1,
               status = $2,
               closed_at = $3
           WHERE id = $4
           RETURNING *`,
          [
            newRepaid.toFixed(7),
            fullyRepaid ? 'repaid' : 'active',
            fullyRepaid ? new Date() : null,
            loan.id,
          ]
        );
        await client.query(
          `INSERT INTO loan_events (loan_id, event_type, amount, payment_id, note)
           VALUES ($1, 'repayment', $2, $3, $4)`,
          [loan.id, amount, paymentId ?? null, note ?? null]
        );
        await client.query(
          `INSERT INTO loan_repayments (loan_id, payer_address, amount, stellar_tx_hash, paid_at, metadata)
           VALUES ($1, $2, $3, $4, NOW(), $5)`,
          [
            loan.id,
            loan.borrower_address,
            amount,
            paymentId ?? null,
            JSON.stringify({ note: note ?? null }),
          ]
        );
        await client.query(
          `INSERT INTO transactions_log (community_id, actor_address, action, metadata)
           VALUES ($1, $2, 'loan_repayment', $3)`,
          [
            loan.community_id,
            loan.borrower_address,
            JSON.stringify({ loan_id: loan.id, amount, fully_repaid: fullyRepaid }),
          ]
        );
        if (fullyRepaid) {
          await client.query(
            `INSERT INTO loan_events (loan_id, event_type, note)
             VALUES ($1, 'closed', 'Loan fully repaid')`,
            [loan.id]
          );
          await client.query(
            `INSERT INTO transactions_log (community_id, actor_address, action, metadata)
             VALUES ($1, $2, 'loan_closed', $3)`,
            [loan.community_id, loan.borrower_address, JSON.stringify({ loan_id: loan.id })]
          );
          await bumpReputation(
            client,
            loan.community_id,
            loan.borrower_address,
            'on_time_repayments'
          );
        }
        return row;
      });

      if (notFound) {
        res.status(404).json({ data: null, error: 'Loan not found' });
        return;
      }
      if (conflictStatus) {
        res
          .status(409)
          .json({ data: null, error: `Cannot repay a loan in status "${String(conflictStatus)}"` });
        return;
      }
      if (exceedsOutstanding !== null) {
        res.status(400).json({
          data: null,
          error: 'Repayment exceeds outstanding balance',
          meta: { outstanding: (exceedsOutstanding as number).toFixed(7) },
        });
        return;
      }

      res.json({ data: withTotals(updated!) });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/v1/loans/detect-defaults
 * Runs automated loan default detection for overdue loans and updates reputation.
 */
loanRouter.post(
  '/detect-defaults',
  requireAuth,
  writeLimiter,
  async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const defaultedLoans = await detectLoanDefaults();
      res.json({
        data: defaultedLoans,
        meta: {
          count: defaultedLoans.length,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/v1/loans/:id/default
 * Marks an `active` loan as defaulted and records it against the borrower's
 * reputation.
 */
loanRouter.post(
  '/:id/default',
  requireAuth,
  writeLimiter,
  validateParams(loanParamsSchema),
  validateBody(defaultLoanSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { note } = req.body as { note?: string };

      const [loan] = await db.query<Loan>('SELECT * FROM loans WHERE id = $1', [req.params.id]);
      if (!loan) {
        res.status(404).json({ data: null, error: 'Loan not found' });
        return;
      }
      if (req.auth!.address !== loan.lender_address) {
        res.status(403).json({ data: null, error: 'Only the lender can default this loan' });
        return;
      }
      if (loan.status !== 'active') {
        res
          .status(409)
          .json({ data: null, error: `Cannot default a loan in status "${loan.status}"` });
        return;
      }
      let notFound = false;
      let conflictStatus: string | null = null;

      const updated = await db.transaction(async (client) => {
        const [loan] = (
          await client.query<Loan>('SELECT * FROM loans WHERE id = $1 FOR UPDATE', [req.params.id])
        ).rows;
        if (!loan) {
          notFound = true;
          return null;
        }
        if (loan.status !== 'active') {
          conflictStatus = loan.status;
          return null;
        }

        const {
          rows: [row],
        } = await client.query<Loan>(
          `UPDATE loans SET status = 'defaulted', closed_at = NOW() WHERE id = $1 RETURNING *`,
          [loan.id]
        );
        await client.query(
          `INSERT INTO loan_events (loan_id, event_type, note)
           VALUES ($1, 'defaulted', $2)`,
          [loan.id, note ?? null]
        );
        await client.query(
          `INSERT INTO transactions_log (community_id, actor_address, action, metadata)
           VALUES ($1, $2, 'loan_defaulted', $3)`,
          [loan.community_id, loan.lender_address, JSON.stringify({ loan_id: loan.id })]
        );
        await bumpReputation(client, loan.community_id, loan.borrower_address, 'defaults');
        await recordAudit(
          req,
          {
            action: 'loan.defaulted',
            resourceType: 'loan',
            resourceId: loan.id,
            communityId: loan.community_id,
            before: { status: loan.status },
            after: { status: 'defaulted', borrower: loan.borrower_address },
          },
          client
        );
        return row;
      });

      if (notFound) {
        res.status(404).json({ data: null, error: 'Loan not found' });
        return;
      }
      if (conflictStatus) {
        res.status(409).json({
          data: null,
          error: `Cannot default a loan in status "${String(conflictStatus)}"`,
        });
        return;
      }

      res.json({ data: withTotals(updated!) });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * DELETE /api/v1/loans/:id
 * Cancels a loan that has not yet been disbursed (status `pending`).
 */
loanRouter.delete(
  '/:id',
  requireAuth,
  writeLimiter,
  validateParams(loanParamsSchema),
  async (req, res, next) => {
    try {
      const [loan] = await db.query<Loan>('SELECT * FROM loans WHERE id = $1', [req.params.id]);
      if (!loan) {
        res.status(404).json({ data: null, error: 'No pending loan found to cancel' });
        return;
      }
      if (
        req.auth!.address !== loan.borrower_address &&
        req.auth!.address !== loan.lender_address
      ) {
        res.status(403).json({
          data: null,
          error: 'Only the borrower or lender can cancel this loan',
        });
        return;
      }

      const result = await db.query<{ id: string }>(
        `UPDATE loans SET status = 'cancelled'
       WHERE id = $1 AND status = 'pending'
       RETURNING id`,
        [req.params.id]
      );
      if (result.length === 0) {
        res.status(404).json({ data: null, error: 'No pending loan found to cancel' });
        return;
      }
      res.json({ data: { id: result[0].id, cancelled: true } });
    } catch (err) {
      next(err);
    }
  }
);
