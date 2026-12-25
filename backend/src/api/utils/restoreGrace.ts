/**
 * How long after a soft delete a community can still be restored.
 *
 * Configured with `COMMUNITY_RESTORE_GRACE_DAYS` (whole days). An unset,
 * non-numeric or non-positive value falls back to the default rather than
 * silently disabling restore or making deletion restorable forever.
 */
export const DEFAULT_RESTORE_GRACE_DAYS = 30;
export const MAX_RESTORE_GRACE_DAYS = 365;

export function getRestoreGraceDays(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.COMMUNITY_RESTORE_GRACE_DAYS?.trim();
  if (!raw || !/^\d+$/.test(raw)) return DEFAULT_RESTORE_GRACE_DAYS;
  const days = Number(raw);
  if (days < 1) return DEFAULT_RESTORE_GRACE_DAYS;
  return Math.min(days, MAX_RESTORE_GRACE_DAYS);
}
