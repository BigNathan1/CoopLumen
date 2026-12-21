/** @jest-environment node */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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

const FRONTEND_DIR = path.resolve(__dirname, '../../..');
const GENERATOR_SCRIPT = path.join(FRONTEND_DIR, 'scripts/generate-api-types.mjs');

describe('Generated OpenAPI frontend types', () => {
  it('keeps hook types aligned with generated OpenAPI schemas', () => {
    expect(TYPE_CHECKS.every(Boolean)).toBe(true);
  });

  it('passes freshness verification against the committed docs/openapi.yaml', () => {
    const output = execFileSync(process.execPath, [GENERATOR_SCRIPT, '--check'], {
      cwd: FRONTEND_DIR,
      encoding: 'utf8',
    });

    expect(output).toContain('is up to date');
  });

  it('fails freshness verification when the spec changes without regenerating api-types.ts', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cooplumen-api-types-'));
    try {
      const specPath = path.join(tmpDir, 'openapi.yaml');
      const outPath = path.join(tmpDir, 'api-types.ts');

      const baseSpec = [
        'openapi: 3.0.3',
        'info:',
        '  title: Test',
        '  version: 1.0.0',
        'paths: {}',
        'components:',
        '  schemas:',
        '    Community:',
        '      type: object',
        '      required: [id, name]',
        '      properties:',
        '        id: { type: string }',
        '        name: { type: string }',
      ].join('\n');

      fs.writeFileSync(specPath, baseSpec, 'utf8');
      execFileSync(process.execPath, [GENERATOR_SCRIPT, '--spec', specPath, '--out', outPath], {
        cwd: FRONTEND_DIR,
      });

      // Mutate the spec by removing `name` without regenerating api-types.ts.
      const driftedSpec = baseSpec
        .replace('      required: [id, name]', '      required: [id]')
        .replace('\n        name: { type: string }', '');
      fs.writeFileSync(specPath, driftedSpec, 'utf8');

      expect(() =>
        execFileSync(
          process.execPath,
          [GENERATOR_SCRIPT, '--check', '--spec', specPath, '--out', outPath],
          { cwd: FRONTEND_DIR, stdio: 'pipe' }
        )
      ).toThrow();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
