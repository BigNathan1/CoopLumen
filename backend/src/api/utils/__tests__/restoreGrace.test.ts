import {
  DEFAULT_RESTORE_GRACE_DAYS,
  MAX_RESTORE_GRACE_DAYS,
  getRestoreGraceDays,
} from '../restoreGrace';

const env = (value?: string) => ({ COMMUNITY_RESTORE_GRACE_DAYS: value }) as NodeJS.ProcessEnv;

describe('getRestoreGraceDays', () => {
  it('defaults when unset or blank', () => {
    expect(getRestoreGraceDays(env())).toBe(DEFAULT_RESTORE_GRACE_DAYS);
    expect(getRestoreGraceDays(env('  '))).toBe(DEFAULT_RESTORE_GRACE_DAYS);
  });

  it('reads a whole number of days', () => {
    expect(getRestoreGraceDays(env('7'))).toBe(7);
    expect(getRestoreGraceDays(env(' 14 '))).toBe(14);
  });

  it.each(['0', '-3', '2.5', 'abc', '1e3'])('falls back to the default for %p', (value) => {
    expect(getRestoreGraceDays(env(value))).toBe(DEFAULT_RESTORE_GRACE_DAYS);
  });

  it('caps very large values', () => {
    expect(getRestoreGraceDays(env('99999'))).toBe(MAX_RESTORE_GRACE_DAYS);
  });
});
