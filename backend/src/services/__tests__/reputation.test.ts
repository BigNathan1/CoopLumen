import {
  NEUTRAL_SCORE,
  calculateReputationScore,
  computeReputationScore,
  recalculateAllReputationScores,
  type ReputationCounts,
  type ReputationClient,
} from '../reputation';

describe('computeReputationScore (the single formula, #1085)', () => {
  const cases: { name: string; counts: ReputationCounts; expected: number }[] = [
    {
      name: 'no loans → neutral score',
      counts: { totalLoans: 0, onTimeRepayments: 0, defaults: 0 },
      expected: NEUTRAL_SCORE,
    },
    {
      name: 'all on time → 100',
      counts: { totalLoans: 3, onTimeRepayments: 3, defaults: 0 },
      expected: 100,
    },
    {
      name: 'partial repayment then default → half the portfolio',
      counts: { totalLoans: 2, onTimeRepayments: 1, defaults: 1 },
      expected: 50,
    },
    {
      name: 'late full repayment counts as neither on time nor default',
      counts: { totalLoans: 1, onTimeRepayments: 0, defaults: 0 },
      expected: 0,
    },
    {
      name: 'cancelled and never-funded loans leave the counts empty → neutral',
      counts: { totalLoans: 0, onTimeRepayments: 0, defaults: 0 },
      expected: NEUTRAL_SCORE,
    },
    {
      name: 'rounds to two decimals',
      counts: { totalLoans: 3, onTimeRepayments: 2, defaults: 1 },
      expected: 66.67,
    },
    {
      name: 'a default among on-time loans still scores below perfect',
      counts: { totalLoans: 4, onTimeRepayments: 3, defaults: 1 },
      expected: 75,
    },
  ];

  it.each(cases)('$name', ({ counts, expected }) => {
    expect(computeReputationScore(counts)).toBe(expected);
  });

  it('never scores an empty history at the extremes', () => {
    const score = computeReputationScore({ totalLoans: 0, onTimeRepayments: 0, defaults: 0 });
    expect(score).toBeGreaterThan(0);
    expect(score).toBeLessThan(100);
    expect(score).toBe(NEUTRAL_SCORE);
  });
});

/** Minimal client capturing every statement in order. */
function recordingClient(rowsByCall: unknown[][]): ReputationClient & {
  calls: { text: string; params?: unknown[] }[];
} {
  const calls: { text: string; params?: unknown[] }[] = [];
  let index = 0;
  return {
    calls,
    query: async (text: string, params?: unknown[]) => {
      calls.push({ text, params });
      const rows = rowsByCall[index++];
      return rows ?? [];
    },
  };
}

describe('calculateReputationScore', () => {
  const address = 'GBORROWER';
  const communityId = 'community-1';

  it('derives counts from funded loans only and persists the score', async () => {
    const client = recordingClient([[{ total_loans: 2, on_time_repayments: 1, defaults: 1 }], []]);

    const result = await calculateReputationScore(client, communityId, address);

    expect(result).toEqual({ score: 50, totalLoans: 2, onTimeRepayments: 1, defaults: 1 });

    const [countsCall, upsertCall] = client.calls;
    expect(countsCall.text).toContain('FROM loans l');
    // Pending requests and cancelled loans are excluded from the counts.
    expect(countsCall.params?.[2]).toEqual(['active', 'overdue', 'repaid', 'defaulted']);
    expect(countsCall.params?.[2]).not.toContain('pending');
    expect(countsCall.params?.[2]).not.toContain('cancelled');

    expect(upsertCall.text).toContain('INSERT INTO reputation_scores');
    expect(upsertCall.params).toEqual([address, communityId, 50, 2, 1, 1]);
  });

  it('stores the neutral score when the member has no funded loans', async () => {
    const client = recordingClient([[{ total_loans: 0, on_time_repayments: 0, defaults: 0 }], []]);

    const result = await calculateReputationScore(client, communityId, address);

    expect(result.score).toBe(NEUTRAL_SCORE);
    expect(client.calls[1].params).toEqual([address, communityId, NEUTRAL_SCORE, 0, 0, 0]);
  });

  it('tolerates a client that returns no rows (pool or transaction client)', async () => {
    const client: ReputationClient = { query: async () => undefined };

    const result = await calculateReputationScore(client, communityId, address);

    expect(result).toEqual({
      score: NEUTRAL_SCORE,
      totalLoans: 0,
      onTimeRepayments: 0,
      defaults: 0,
    });
  });
});

describe('recalculateAllReputationScores', () => {
  it('rewrites every stored row and every borrower with loan history', async () => {
    const client = recordingClient([
      [
        { stellar_address: 'GONE', community_id: 'c1' },
        { stellar_address: 'GTWO', community_id: 'c2' },
      ],
      [{ total_loans: 1, on_time_repayments: 1, defaults: 0 }],
      [],
      [{ total_loans: 0, on_time_repayments: 0, defaults: 0 }],
      [],
    ]);

    const count = await recalculateAllReputationScores(client);

    expect(count).toBe(2);
    const upserts = client.calls.filter((call) =>
      call.text.includes('INSERT INTO reputation_scores')
    );
    expect(upserts).toHaveLength(2);
    expect(upserts[0].params).toEqual(['GONE', 'c1', 100, 1, 1, 0]);
    expect(upserts[1].params).toEqual(['GTWO', 'c2', NEUTRAL_SCORE, 0, 0, 0]);
  });
});
