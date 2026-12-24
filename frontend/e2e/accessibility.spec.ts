import type { APIRequestContext, Page } from '@playwright/test';
import { expectNoAccessibilityViolations } from './support/accessibility';
import { createCommunity, type CommunityRecord } from './support/api';
import { expect, test } from './support/fixtures';
import { E2E_WALLET_ADDRESS, installFreighter } from './support/freighter';
import { createSessionToken, E2E_MEMBER_ADDRESS } from './support/session';

/** The stack's fake Horizon (frontend/e2e/support/fake-horizon.mjs). */
const HORIZON_URL = process.env.PLAYWRIGHT_HORIZON_URL ?? 'http://127.0.0.1:8100';

const PROPOSAL_TITLE = 'Fund the community clinic';

/** A community the suite's wallet belongs to, with a proposal and a pending loan. */
async function arrangeCommunity(
  request: APIRequestContext,
  apiUrl: string
): Promise<CommunityRecord> {
  const token = createSessionToken(E2E_WALLET_ADDRESS);
  const community = await createCommunity(request, apiUrl, token, {
    name: `Accessibility E2E ${Date.now()}`,
    description: 'Community created by the Playwright accessibility checks',
    issuerPublicKey: E2E_WALLET_ADDRESS,
    assetCode: 'AXE',
    assetIssuer: E2E_WALLET_ADDRESS,
  });

  const proposal = await request.post(`${apiUrl}/api/v1/proposals`, {
    headers: { Authorization: `Bearer ${token}` },
    data: {
      communityId: community.id,
      title: PROPOSAL_TITLE,
      description: 'Release the approved grant for essential medical supplies.',
    },
  });
  expect(proposal.status(), await proposal.text()).toBe(201);

  // Another member asks for a loan, which needs a balance to borrow against.
  const added = await request.post(`${apiUrl}/api/v1/communities/${community.id}/members`, {
    headers: { Authorization: `Bearer ${token}` },
    data: { stellarAddress: E2E_MEMBER_ADDRESS },
  });
  expect(added.status()).toBe(201);
  const funded = await request.put(`${HORIZON_URL}/_e2e/accounts/${E2E_MEMBER_ADDRESS}`, {
    data: {
      balances: [{ asset_code: 'AXE', asset_issuer: E2E_WALLET_ADDRESS, balance: '1000' }],
    },
  });
  expect(funded.ok()).toBe(true);
  const loan = await request.post(`${apiUrl}/api/v1/loans/request`, {
    headers: { Authorization: `Bearer ${createSessionToken(E2E_MEMBER_ADDRESS)}` },
    data: {
      communityId: community.id,
      amount: '100',
      purpose: 'Seed stock for the market garden',
      dueAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
    },
  });
  expect(loan.status()).toBe(201);

  return community;
}

async function connectWallet(page: Page): Promise<void> {
  await installFreighter(page);
  await page.goto('/dashboard');
  await page.getByRole('button', { name: 'Connect Freighter' }).click();
  await expect(page.getByText('Connected', { exact: true })).toBeVisible();
}

for (const theme of ['light', 'dark'] as const) {
  test.describe(`accessibility in the ${theme} theme`, () => {
    test.use({ colorScheme: theme });

    let community: CommunityRecord;

    test.beforeAll(async ({ request, apiUrl }) => {
      community = await arrangeCommunity(request, apiUrl);
    });

    test.afterEach(async ({ page }) => {
      // Guards the check itself: a scan in the wrong theme proves nothing.
      await expect(page.locator('html')).toHaveClass(new RegExp(`(^|\\s)${theme}(\\s|$)`));
    });

    test('home', async ({ page }) => {
      await page.goto('/');
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expectNoAccessibilityViolations(page);
    });

    test('communities list', async ({ page }) => {
      await page.goto('/communities');
      await expect(page.getByRole('heading', { level: 3 }).first()).toBeVisible();
      await expectNoAccessibilityViolations(page);
    });

    test('community detail', async ({ page }) => {
      await page.goto(`/communities/${community.id}`);
      await expect(page.getByRole('heading', { level: 1, name: community.name })).toBeVisible();
      await expect(page.getByText('admin').first()).toBeVisible();
      await expectNoAccessibilityViolations(page);
    });

    test('loans', async ({ page }) => {
      // The lender's view, which adds the loan actions to the table.
      await connectWallet(page);
      await page.goto(`/communities/${community.id}/loans`);
      await expect(page.getByRole('heading', { level: 1, name: 'Loans' })).toBeVisible();
      await expect(page.getByRole('button', { name: /^Disburse loan/ })).toBeVisible();
      await expectNoAccessibilityViolations(page);
    });

    test('governance', async ({ page }) => {
      await page.goto(`/governance?communityId=${community.id}`);
      await expect(page.getByText(PROPOSAL_TITLE)).toBeVisible();
      await expectNoAccessibilityViolations(page);
    });

    test('profile', async ({ page }) => {
      await connectWallet(page);
      await page.goto('/profile');
      await expect(page.getByText(community.name)).toBeVisible();
      await expectNoAccessibilityViolations(page);
    });
  });
}

test.describe('the accessibility helper', () => {
  test.beforeEach(async ({ page }) => {
    await page.setContent(
      '<html lang="en"><title>Unnamed button</title><main><h1>Test</h1><button></button></main></html>'
    );
  });

  test('fails on a critical violation and names the rule', async ({ page }) => {
    await expect(expectNoAccessibilityViolations(page)).rejects.toThrow('button-name (critical)');
  });

  test('skips a rule disabled with a reason', async ({ page }) => {
    await expectNoAccessibilityViolations(page, {
      disabledRules: { 'button-name': 'The page is a fixture for this test.' },
    });
  });

  test('refuses to disable a rule without a reason', async ({ page }) => {
    await expect(
      expectNoAccessibilityViolations(page, { disabledRules: { 'button-name': ' ' } })
    ).rejects.toThrow('Explain why the axe rule "button-name" is disabled.');
  });
});
