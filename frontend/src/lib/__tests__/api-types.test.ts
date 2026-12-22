/** @jest-environment node */

import type { components } from '@/lib/api-types';
import type { Community } from '@/hooks/useCommunities';
import type { CreateCommunityInput } from '@/hooks/useCreateCommunity';
import type { Loan, LoanDetail, LoanEvent, LoanStatus } from '@/hooks/useLoans';
import type { CreateLoanInput } from '@/hooks/useCreateLoan';
import type { Proposal, ProposalStatus, ProposalType, Tally } from '@/hooks/useProposal';

type AssertExact<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never;

// Compile-time guarantees that hook types resolve directly to generated OpenAPI schemas.
const TYPE_CHECKS: [
  AssertExact<Community, components['schemas']['Community']>,
  AssertExact<CreateCommunityInput, components['schemas']['CreateCommunity']>,
  AssertExact<Loan, components['schemas']['Loan']>,
  AssertExact<LoanStatus, components['schemas']['LoanStatus']>,
  AssertExact<LoanEvent, components['schemas']['LoanEvent']>,
  AssertExact<LoanDetail, components['schemas']['LoanDetail']>,
  AssertExact<CreateLoanInput, components['schemas']['CreateLoan']>,
  AssertExact<Proposal, components['schemas']['GovernanceProposal']>,
  AssertExact<ProposalType, components['schemas']['ProposalType']>,
  AssertExact<ProposalStatus, components['schemas']['ProposalStatus']>,
  AssertExact<Tally, components['schemas']['ProposalVoteTally']>,
] = [true, true, true, true, true, true, true, true, true, true, true];

describe('Generated OpenAPI frontend types', () => {
  // Freshness of api-types.ts against docs/openapi.yaml is covered by
  // scripts/__tests__/generate-api-types.test.mjs and `npm run check:api-types` in CI.
  it('keeps hook types aligned with generated OpenAPI schemas', () => {
    expect(TYPE_CHECKS.every(Boolean)).toBe(true);
  });
});
