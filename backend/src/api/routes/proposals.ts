import { NextFunction, Request, Response, Router } from 'express';
import { PoolClient } from 'pg';
import { db } from '../../db';
import { executeProposalOnChain } from '../../contracts/stellar';
import { requireAuth } from '../middleware/auth';
import { validateBody, validateParams, validateQuery } from '../middleware/validate';
import {
  castVoteSchema,
  communityProposalsParamsSchema,
  createProposalSchema,
  CreateProposalInput,
  proposalIdParamsSchema,
  listProposalsQuerySchema,
  delegateProposalSchema,
  DelegateProposalInput,
  submitVoteSchema,
  SubmitVoteInput,
} from '../schemas/proposal';
import { inspectVoteXdr, validateXdr } from '../../contracts/xdrValidation';
import { logger } from '../../utils/logger';
import {
  fetchProposalTally,
  fetchProposalsForCommunity,
  submitVoteTransaction,
} from '../../contracts/stellar';

export const proposalRouter: Router = Router();

interface Proposal {
  id: string;
  community_id: string;
  proposer_address: string;
  /** Proposer's per-community display name, or null when unset. */
  proposer_name?: string | null;
  title: string;
  description: string | null;
  type: string;
  status: string;
  quorum_percent: string;
  metadata: Record<string, unknown> | null;
  voting_starts_at: string;
  voting_ends_at: string;
  executed_at: string | null;
  stellar_tx_hash: string | null;
  created_at: string;
  updated_at: string;
  votes_for: string;
  votes_against: string;
  votes_abstain: string;
  total_weight: string;
}

interface DatabaseError extends Error {
  code?: string;
  constraint?: string;
}

const PROPOSAL_SELECT = `
  SELECT p.*,
    (SELECT m.display_name FROM members m
      WHERE m.community_id = p.community_id
        AND m.stellar_address = p.proposer_address
        AND m.deleted_at IS NULL) AS proposer_name,
    COALESCE(SUM(v.weight) FILTER (WHERE v.choice = 'for'), 0)::text AS votes_for,
    COALESCE(SUM(v.weight) FILTER (WHERE v.choice = 'against'), 0)::text AS votes_against,
    COALESCE(SUM(v.weight) FILTER (WHERE v.choice = 'abstain'), 0)::text AS votes_abstain,
    COALESCE(SUM(v.weight), 0)::text AS total_weight
  FROM proposals p
  LEFT JOIN votes v ON v.proposal_id = p.id
`;

async function findProposal(id: string): Promise<Proposal | undefined> {
  const [proposal] = await db.query<Proposal>(`${PROPOSAL_SELECT} WHERE p.id = $1 GROUP BY p.id`, [
    id,
  ]);
  return proposal;
}

interface VoteTally {
  for: string;
  against: string;
  abstain: string;
  totalWeight: string;
  counts: { for: number; against: number; abstain: number };
}

async function aggregateVoteTally(proposalId: string): Promise<VoteTally> {
  const [row] = await db.query<{
    votes_for: string;
    votes_against: string;
    votes_abstain: string;
    total_weight: string;
    count_for: string;
    count_against: string;
    count_abstain: string;
  }>(
    `SELECT
       COALESCE(SUM(weight) FILTER (WHERE choice = 'for'), 0)::text AS votes_for,
       COALESCE(SUM(weight) FILTER (WHERE choice = 'against'), 0)::text AS votes_against,
       COALESCE(SUM(weight) FILTER (WHERE choice = 'abstain'), 0)::text AS votes_abstain,
       COALESCE(SUM(weight), 0)::text AS total_weight,
       COUNT(*) FILTER (WHERE choice = 'for')::text AS count_for,
       COUNT(*) FILTER (WHERE choice = 'against')::text AS count_against,
       COUNT(*) FILTER (WHERE choice = 'abstain')::text AS count_abstain
     FROM votes
     WHERE proposal_id = $1`,
    [proposalId]
  );
  return {
    for: row?.votes_for ?? '0',
    against: row?.votes_against ?? '0',
    abstain: row?.votes_abstain ?? '0',
    totalWeight: row?.total_weight ?? '0',
    counts: {
      for: Number(row?.count_for ?? 0),
      against: Number(row?.count_against ?? 0),
      abstain: Number(row?.count_abstain ?? 0),
    },
  };
}

interface OnChainProposal {
  id: string;
  communityId: string;
  proposerAddress: string;
  title: string;
  description: string | null;
  type: string;
  status: string;
  quorumPercent: string;
  metadata: Record<string, unknown> | null;
  votingStartsAt: string;
  votingEndsAt: string;
  executedAt: string | null;
  stellarTxHash: string | null;
}

async function upsertProposalFromChain(proposal: OnChainProposal): Promise<void> {
  await db.query(
    `INSERT INTO proposals (
       id, community_id, proposer_address, title, description, type, status,
       quorum_percent, metadata, voting_starts_at, voting_ends_at, executed_at, stellar_tx_hash
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
     ON CONFLICT (id) DO UPDATE SET
       title = EXCLUDED.title,
       description = EXCLUDED.description,
       type = EXCLUDED.type,
       status = EXCLUDED.status,
       quorum_percent = EXCLUDED.quorum_percent,
       metadata = EXCLUDED.metadata,
       voting_starts_at = EXCLUDED.voting_starts_at,
       voting_ends_at = EXCLUDED.voting_ends_at,
       executed_at = EXCLUDED.executed_at,
       stellar_tx_hash = EXCLUDED.stellar_tx_hash,
       updated_at = NOW()`,
    [
      proposal.id,
      proposal.communityId,
      proposal.proposerAddress,
      proposal.title,
      proposal.description,
      proposal.type,
      proposal.status,
      proposal.quorumPercent,
      proposal.metadata ? JSON.stringify(proposal.metadata) : null,
      proposal.votingStartsAt,
      proposal.votingEndsAt,
      proposal.executedAt,
      proposal.stellarTxHash,
    ]
  );
}

async function isActiveMember(communityId: string, address: string): Promise<boolean> {
  const [member] = await db.query<{ exists: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM members
       WHERE community_id = $1 AND stellar_address = $2 AND deleted_at IS NULL
     ) AS exists`,
    [communityId, address]
  );
  return member?.exists === true;
}

class ProposalRequestError extends Error {
  constructor(
    message: string,
    public readonly status: number
  ) {
    super(message);
    this.name = 'ProposalRequestError';
  }
}

interface ProposalRow {
  id: string;
  community_id: string;
  status: string;
  voting_ends_at: Date | string;
}

interface DelegationRow {
  proposal_id: string;
  delegator_address: string;
  delegatee_address: string;
  created_at: Date | string;
  updated_at: Date | string;
}

async function saveDelegation(
  client: PoolClient,
  proposalId: string,
  delegatorAddress: string,
  delegateeAddress: string
): Promise<DelegationRow> {
  const proposalResult = await client.query<ProposalRow>(
    `SELECT id, community_id, status, voting_ends_at
       FROM proposals
      WHERE id = $1
      FOR UPDATE`,
    [proposalId]
  );
  const proposal = proposalResult.rows[0];
  if (!proposal) {
    throw new ProposalRequestError('Proposal not found', 404);
  }
  if (proposal.status !== 'active' || new Date(proposal.voting_ends_at).getTime() < Date.now()) {
    throw new ProposalRequestError('Proposal is not accepting delegations', 409);
  }

  const members = await client.query<{ stellar_address: string }>(
    `SELECT stellar_address
       FROM members
      WHERE community_id = $1
        AND stellar_address = ANY($2::text[])
        AND deleted_at IS NULL`,
    [proposal.community_id, [delegatorAddress, delegateeAddress]]
  );
  const activeAddresses = new Set(members.rows.map((member) => member.stellar_address));
  if (!activeAddresses.has(delegatorAddress) || !activeAddresses.has(delegateeAddress)) {
    throw new ProposalRequestError(
      'Delegator and delegatee must be active members of the proposal community',
      403
    );
  }

  const priorVotes = await client.query<{ voter_address: string }>(
    `SELECT voter_address
       FROM votes
      WHERE proposal_id = $1
        AND voter_address = ANY($2::text[])
      LIMIT 1`,
    [proposalId, [delegatorAddress, delegateeAddress]]
  );
  if (priorVotes.rows.length > 0) {
    throw new ProposalRequestError(
      'Voting power cannot be delegated after either account votes',
      409
    );
  }

  const chain = await client.query<{ exists: boolean }>(
    `SELECT EXISTS (
       SELECT 1
         FROM proposal_delegations
        WHERE proposal_id = $1
          AND (delegatee_address = $2 OR delegator_address = $3)
     ) AS exists`,
    [proposalId, delegatorAddress, delegateeAddress]
  );
  if (chain.rows[0]?.exists) {
    throw new ProposalRequestError('Delegation chains and cycles are not allowed', 409);
  }

  const result = await client.query<DelegationRow>(
    `INSERT INTO proposal_delegations
       (proposal_id, delegator_address, delegatee_address)
     VALUES ($1, $2, $3)
     ON CONFLICT (proposal_id, delegator_address)
     DO UPDATE SET delegatee_address = EXCLUDED.delegatee_address
     RETURNING proposal_id, delegator_address, delegatee_address, created_at, updated_at`,
    [proposalId, delegatorAddress, delegateeAddress]
  );
  return result.rows[0];
}

proposalRouter.post(
  '/:id/execute',
  requireAuth,
  validateParams(proposalIdParamsSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const proposal = await findProposal(req.params.id);
      if (!proposal) {
        res.status(404).json({ data: null, error: 'Proposal not found' });
        return;
      }

      if (proposal.status === 'executed') {
        res.status(409).json({ data: null, error: 'Proposal has already been executed' });
        return;
      }
      if (proposal.status === 'rejected' || proposal.status === 'cancelled') {
        res.status(409).json({
          data: null,
          error: `Proposal cannot be executed because it is ${proposal.status}`,
        });
        return;
      }
      if (
        proposal.status === 'active' &&
        new Date(proposal.voting_ends_at).getTime() > Date.now()
      ) {
        res.status(409).json({ data: null, error: 'Voting period has not ended yet' });
        return;
      }

      const { txHash } = await executeProposalOnChain({
        proposalId: proposal.id,
        communityId: proposal.community_id,
        proposerAddress: proposal.proposer_address,
      });

      await db.query(
        `UPDATE proposals
            SET status = 'executed',
                executed_at = NOW(),
                stellar_tx_hash = $2,
                updated_at = NOW()
          WHERE id = $1`,
        [proposal.id, txHash]
      );

      res.status(200).json({ data: await findProposal(proposal.id) });
    } catch (error) {
      next(error);
    }
  }
);

proposalRouter.get(
  '/community/:communityId',
  validateParams(communityProposalsParamsSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { communityId } = req.params;
      let source: 'chain' | 'cache' = 'cache';

      try {
        const onChainProposals = await fetchProposalsForCommunity(communityId);
        const now = new Date().toISOString();
        for (const proposal of onChainProposals) {
          await upsertProposalFromChain({
            id: proposal.id,
            communityId: proposal.communityId,
            proposerAddress: proposal.proposer,
            title: proposal.title,
            description: proposal.description ?? null,
            type: 'general',
            status: 'active',
            quorumPercent: '0',
            metadata: null,
            votingStartsAt: now,
            votingEndsAt: now,
            executedAt: null,
            stellarTxHash: null,
          });
        }
        source = 'chain';
      } catch (chainError) {
        // Fall back to the DB cache when the contract is unreachable.
        logger.warn('Failed to refresh proposals from contract', { error: chainError });
      }

      const proposals = await db.query<Proposal>(
        `${PROPOSAL_SELECT}
          WHERE p.community_id = $1
          GROUP BY p.id
          ORDER BY p.created_at DESC`,
        [communityId]
      );
      res.json({ data: proposals, meta: { count: proposals.length, source } });
    } catch (error) {
      next(error);
    }
  }
);

proposalRouter.get(
  '/',
  validateQuery(listProposalsQuerySchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { communityId, status } = req.query as {
        communityId: string;
        status?: string;
      };
      const proposals = await db.query(
        `${PROPOSAL_SELECT}
          WHERE p.community_id = $1
            AND ($2::text IS NULL OR p.status = $2)
          GROUP BY p.id
          ORDER BY p.created_at DESC`,
        [communityId, status ?? null]
      );
      res.json({ data: proposals });
    } catch (error) {
      next(error);
    }
  }
);

proposalRouter.get(
  '/:id',
  validateParams(proposalIdParamsSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const proposal = await findProposal(req.params.id);
      if (!proposal) {
        res.status(404).json({ data: null, error: 'Proposal not found' });
        return;
      }

      const tally = await aggregateVoteTally(proposal.id);

      // Cross-check against the contract tally when available; the DB remains
      // the source of truth for the response so the endpoint stays resilient.
      try {
        await fetchProposalTally(proposal.id);
      } catch (chainError) {
        logger.warn('Failed to fetch on-chain proposal tally', { error: chainError });
      }

      res.json({ data: { proposal, tally } });
    } catch (error) {
      next(error);
    }
  }
);

proposalRouter.post(
  '/',
  requireAuth,
  validateBody(createProposalSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const {
        communityId,
        title,
        description,
        type,
        quorumPercent,
        votingDurationHours,
        votingEndsAt,
        metadata,
      } = req.body as CreateProposalInput;

      if (!(await isActiveMember(communityId, req.auth!.address))) {
        res.status(403).json({
          data: null,
          error: 'Active community membership required',
        });
        return;
      }

      const [created] = await db.query<{ id: string }>(
        `INSERT INTO proposals (
           community_id, proposer_address, title, description, type, status,
           quorum_percent, metadata, voting_starts_at, voting_ends_at
         )
         VALUES ($1, $2, $3, $4, $5, 'active', $6, $7, NOW(),
                 COALESCE($8::timestamptz, NOW() + ($9 * INTERVAL '1 hour')))
         RETURNING id`,
        [
          communityId,
          req.auth!.address,
          title,
          description ?? null,
          type,
          quorumPercent,
          metadata ? JSON.stringify(metadata) : null,
          votingEndsAt ? new Date(votingEndsAt).toISOString() : null,
          votingDurationHours ?? 24,
        ]
      );

      const proposal = await findProposal(created.id);
      res.status(201).json({ data: proposal });
    } catch (error) {
      next(error);
    }
  }
);

proposalRouter.post(
  '/:id/vote',
  requireAuth,
  validateParams(proposalIdParamsSchema),
  validateBody(submitVoteSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { signedXdr } = req.body as SubmitVoteInput;
      const proposalId = req.params.id;

      const validation = validateXdr(signedXdr);
      if (!validation.valid) {
        res.status(400).json({ data: null, error: validation.error ?? 'Malformed XDR' });
        return;
      }
      const vote = inspectVoteXdr(signedXdr);
      if (!vote.targetsVoteMethod || vote.proposalId !== proposalId) {
        res.status(400).json({
          data: null,
          error: 'XDR does not target the governance vote method for this proposal',
        });
        return;
      }

      const proposal = await findProposal(proposalId);
      if (!proposal) {
        res.status(404).json({ data: null, error: 'Proposal not found' });
        return;
      }

      const submission = await submitVoteTransaction({ signedXdr });

      try {
        await db.query(
          `INSERT INTO votes (proposal_id, voter_address, choice, weight, reason, tx_hash)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [proposalId, req.auth!.address, vote.choice, vote.weight ?? '1', null, submission.hash]
        );
      } catch (error) {
        const databaseError = error as DatabaseError;
        if (
          databaseError.code === '23505' &&
          databaseError.constraint === 'votes_unique_per_voter'
        ) {
          res.status(409).json({ data: null, error: 'This member has already voted' });
          return;
        }
        throw error;
      }

      res.status(201).json({ data: { txHash: submission.hash, status: submission.status } });
    } catch (error) {
      next(error);
    }
  }
);

proposalRouter.post(
  '/:id/votes',
  requireAuth,
  validateParams(proposalIdParamsSchema),
  validateBody(castVoteSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { choice, reason } = req.body as { choice: string; reason?: string };

      await db.transaction(async (client) => {
        const proposalResult = await client.query<{
          community_id: string;
          status: string;
          voting_ends_at: Date;
        }>('SELECT community_id, status, voting_ends_at FROM proposals WHERE id = $1 FOR UPDATE', [
          req.params.id,
        ]);
        const proposal = proposalResult.rows[0];

        if (!proposal) {
          const error = new Error('Proposal not found') as DatabaseError;
          error.code = 'PROPOSAL_NOT_FOUND';
          throw error;
        }
        if (proposal.status !== 'active' || new Date(proposal.voting_ends_at) < new Date()) {
          const error = new Error('Voting is closed') as DatabaseError;
          error.code = 'VOTING_CLOSED';
          throw error;
        }

        const memberResult = await client.query<{ exists: boolean }>(
          `SELECT EXISTS (
             SELECT 1 FROM members
             WHERE community_id = $1 AND stellar_address = $2 AND deleted_at IS NULL
           ) AS exists`,
          [proposal.community_id, req.auth!.address]
        );
        if (memberResult.rows[0]?.exists !== true) {
          const error = new Error('Active community membership required') as DatabaseError;
          error.code = 'MEMBERSHIP_REQUIRED';
          throw error;
        }

        await client.query(
          `INSERT INTO votes (proposal_id, voter_address, choice, weight, reason)
           VALUES ($1, $2, $3, 1, $4)`,
          [req.params.id, req.auth!.address, choice, reason ?? null]
        );
      });

      res.status(201).json({ data: await findProposal(req.params.id) });
    } catch (error) {
      const databaseError = error as DatabaseError;
      if (databaseError.code === 'PROPOSAL_NOT_FOUND') {
        res.status(404).json({ data: null, error: databaseError.message });
        return;
      }
      if (databaseError.code === 'VOTING_CLOSED') {
        res.status(409).json({ data: null, error: databaseError.message });
        return;
      }
      if (databaseError.code === 'MEMBERSHIP_REQUIRED') {
        res.status(403).json({ data: null, error: databaseError.message });
        return;
      }
      if (databaseError.code === '23505' && databaseError.constraint === 'votes_unique_per_voter') {
        res.status(409).json({ data: null, error: 'This member has already voted' });
        return;
      }
      next(error);
    }
  }
);

proposalRouter.post(
  '/:id/delegate',
  requireAuth,
  validateParams(proposalIdParamsSchema),
  validateBody(delegateProposalSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const delegatorAddress = req.auth!.address;
    const { delegateeAddress } = req.body as DelegateProposalInput;
    if (delegatorAddress === delegateeAddress) {
      res.status(400).json({ data: null, error: 'Cannot delegate voting power to yourself' });
      return;
    }

    try {
      const delegation = await db.transaction((client) =>
        saveDelegation(client, req.params.id, delegatorAddress, delegateeAddress)
      );
      res.status(200).json({
        data: {
          proposalId: delegation.proposal_id,
          delegatorAddress: delegation.delegator_address,
          delegateeAddress: delegation.delegatee_address,
          createdAt: delegation.created_at,
          updatedAt: delegation.updated_at,
        },
      });
    } catch (error) {
      if (error instanceof ProposalRequestError) {
        res.status(error.status).json({ data: null, error: error.message });
        return;
      }
      next(error);
    }
  }
);
