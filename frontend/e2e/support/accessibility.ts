import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

/** The impacts that fail a test. Axe also reports `minor` and `moderate`. */
const FAILING_IMPACTS = ['serious', 'critical'];

export interface AccessibilityOptions {
  /**
   * Axe rules to skip, each with the reason it is safe to skip here:
   *
   * ```ts
   * await expectNoAccessibilityViolations(page, {
   *   disabledRules: { 'color-contrast': 'The map is a third-party image, see #123.' },
   * });
   * ```
   *
   * The reason is required: a rule without one fails the test.
   */
  disabledRules?: Record<string, string>;
}

/** Rule ids to disable, once each is known to have a reason. */
function rulesToDisable(disabledRules: Record<string, string>): string[] {
  for (const [rule, reason] of Object.entries(disabledRules)) {
    if (!reason.trim()) {
      throw new Error(`Explain why the axe rule "${rule}" is disabled.`);
    }
  }
  return Object.keys(disabledRules);
}

/**
 * Fails when axe finds a serious or critical accessibility violation.
 *
 * Call it once the page shows its real content: axe only checks what is on
 * the page at that moment. The failure names each rule, links to its
 * documentation and lists the elements that break it.
 *
 * The page is left in reduced motion mode, which the scan needs to be stable.
 */
export async function expectNoAccessibilityViolations(
  page: Page,
  { disabledRules = {} }: AccessibilityOptions = {}
): Promise<void> {
  const disabled = rulesToDisable(disabledRules);

  // Text that is still fading in has less contrast than it ends up with. The
  // page transition restarts its fade once React hydrates, so waiting for the
  // running animations is not enough: reduced motion turns it off entirely.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.evaluate(async () => {
    const finite = document
      .getAnimations()
      .filter((animation) => animation.effect?.getComputedTiming().endTime !== Infinity);
    await Promise.allSettled(finite.map((animation) => animation.finished));
  });

  const { violations } = await new AxeBuilder({ page }).disableRules(disabled).analyze();

  const failures = violations
    .filter(({ impact }) => impact && FAILING_IMPACTS.includes(impact))
    .map(({ id, impact, help, helpUrl, nodes }) => ({
      rule: `${id} (${impact}): ${help}`,
      helpUrl,
      elements: nodes.map((node) => `${node.target.join(' ')} | ${node.failureSummary ?? ''}`),
    }));

  expect(failures, `Accessibility violations on ${page.url()}`).toEqual([]);
}
