import useSWR from 'swr';
import { api, ApiError } from '@/lib/api';
import type { components, paths } from '@/lib/api-types';

export type ProposalType = components['schemas']['ProposalType'];
export type ProposalStatus = components['schemas']['ProposalStatus'];

/** Proposal metadata and the latest aggregate ballot weights. */
export type Proposal = components['schemas']['GovernanceProposal'];

/** Aggregate ballot weights for a proposal, as returned by the detail endpoint. */
export type Tally = components['schemas']['ProposalVoteTally'];

/** Proposal detail payload: metadata plus the current vote tally. */
export type ProposalDetail = Proposal & {
  tally: Tally;
};

/** Envelope returned by `GET /api/v1/proposals/:id`. */
type ProposalDetailEnvelope =
  paths['/api/v1/proposals/{id}']['get']['responses'][200]['content']['application/json'];

/** How often an open proposal's tally is refreshed from the backend. */
export const PROPOSAL_REFRESH_MS = 5_000;

/**
 * Reads one proposal and keeps its vote tally current while the view is open.
 * Pass an empty or null id to defer the request until route data is available.
 *
 * The detail endpoint wraps the payload in a `{ data }` envelope; the envelope
 * is unwrapped here so consumers receive a `ProposalDetail` directly. Failures
 * surface as `ApiError` via SWR's `error` for the component's error state.
 */
export function useProposal(id: string | null | undefined) {
  const path = id ? `/api/v1/proposals/${encodeURIComponent(id)}` : null;

  return useSWR<ProposalDetail, ApiError>(
    path,
    async () => {
      const response = await api.get<ProposalDetailEnvelope>(path as string, { auth: false });
      return { ...response.data.proposal, tally: response.data.tally };
    },
    {
      refreshInterval: PROPOSAL_REFRESH_MS,
      keepPreviousData: true,
      refreshWhenHidden: false,
      revalidateOnFocus: true,
    }
  );
}
