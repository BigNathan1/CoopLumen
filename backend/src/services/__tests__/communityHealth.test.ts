import {
  calculateCommunityHealth,
  type CommunityHealthRawMetrics,
} from '../communityHealth';

describe('calculateCommunityHealth', () => {
  const baseMetrics: CommunityHealthRawMetrics = {
    activeMembers: 10,
    participatingMembers: 5,
    recentTransactions: 25,
    repaidAmount: 800,
    dueAmount: 1000,
  };

  it('calculates the weighted community health score', () => {
    const result = calculateCommunityHealth(baseMetrics);

    expect(result.activityScore).toBe(50);
    expect(result.participationRate).toBe(50);
    expect(result.repaymentRate).toBe(80);

    expect(result.score).toBe(62);
  });

  it('returns the configured activity window', () => {
    const result = calculateCommunityHealth(baseMetrics);

    expect(result.windowDays).toBe(30);
  });

  it('normalizes available metrics when repayment data is unavailable', () => {
    const result = calculateCommunityHealth({
      ...baseMetrics,
      dueAmount: 0,
      repaidAmount: 0,
    });

    expect(result.repaymentRate).toBeNull();
    expect(result.activityScore).toBe(50);
    expect(result.participationRate).toBe(50);
    expect(result.score).toBe(50);
  });

  it('returns null scores when the community has no members', () => {
    const result = calculateCommunityHealth({
      activeMembers: 0,
      participatingMembers: 0,
      recentTransactions: 0,
      repaidAmount: 0,
      dueAmount: 0,
    });

    expect(result.score).toBeNull();
    expect(result.activityScore).toBeNull();
    expect(result.participationRate).toBeNull();
    expect(result.repaymentRate).toBeNull();
  });

  it('caps activity at 100', () => {
    const result = calculateCommunityHealth({
      ...baseMetrics,
      recentTransactions: 1000,
    });

    expect(result.activityScore).toBe(100);
  });

  it('caps repayment at 100', () => {
    const result = calculateCommunityHealth({
      ...baseMetrics,
      repaidAmount: 1500,
    });

    expect(result.repaymentRate).toBe(100);
  });

  it('does not allow negative scores', () => {
    const result = calculateCommunityHealth({
      ...baseMetrics,
      recentTransactions: -10,
      participatingMembers: -2,
      repaidAmount: -100,
    });

    expect(result.activityScore).toBe(0);
    expect(result.participationRate).toBe(0);
    expect(result.repaymentRate).toBe(0);
  });

  it('handles a community with no recent activity', () => {
    const result = calculateCommunityHealth({
      ...baseMetrics,
      recentTransactions: 0,
      participatingMembers: 0,
    });

    expect(result.activityScore).toBe(0);
    expect(result.participationRate).toBe(0);
  });
});
