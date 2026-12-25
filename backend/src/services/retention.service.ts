import { runRetentionJob } from '../jobs/retention';
import { logger } from '../utils/logger';

let timer: NodeJS.Timeout | null = null;
let running = false;

async function tick(): Promise<void> {
  if (running) return;
  running = true;
  try {
    const result = await runRetentionJob();
    if (result.ran && (result.idempotencyKeysDeleted > 0 || result.notificationsDeleted > 0)) {
      logger.info(
        `Retention job deleted ${result.idempotencyKeysDeleted} idempotency key(s) ` +
          `and ${result.notificationsDeleted} read notification(s)`
      );
    }
  } catch (error) {
    logger.error('Retention job failed', { error });
  } finally {
    running = false;
  }
}

/**
 * Starts the periodic retention sweep. The timer is unref'd so it never keeps
 * the process alive on its own, and a slow sweep is never overlapped. Several
 * instances may run it: the job's advisory lock makes all but one skip.
 */
export function startRetentionJob(intervalMs: number): void {
  if (timer) return;
  timer = setInterval(() => void tick(), intervalMs);
  timer.unref();
}

/** Stops the sweep, waiting for no in-flight run (the tick finishes itself). */
export function stopRetentionJob(): void {
  if (!timer) return;
  clearInterval(timer);
  timer = null;
}
