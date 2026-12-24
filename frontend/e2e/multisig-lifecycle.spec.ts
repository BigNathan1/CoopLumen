import type { APIRequestContext, Browser, Locator, Page } from '@playwright/test';
import { createCommunity } from './support/api';
import { expect, test } from './support/fixtures';
import {
  E2E_COSIGNER_WALLET,
  E2E_WALLET,
  installFreighter,
  type E2EWallet,
} from './support/freighter';
import { createSessionToken } from './support/session';
import { buildPaymentEnvelope, isSameTransaction, signersOf } from './support/transaction';

/** The stack's fake Horizon (frontend/e2e/support/fake-horizon.mjs). */
const HORIZON_URL = process.env.PLAYWRIGHT_HORIZON_URL ?? 'http://127.0.0.1:8100';

// The proposer registered the community, so its account is the treasury.
const PROPOSER = E2E_WALLET;
const COSIGNER = E2E_COSIGNER_WALLET;

interface MultiSigRecord {
  id: string;
  status: string;
  current_signatures: number;
  required_signatures: number;
  stellar_tx_hash: string | null;
}

interface Proposal {
  communityId: string;
  id: string;
  title: string;
  envelope: string;
}

function bearer(wallet: E2EWallet) {
  return { Authorization: `Bearer ${createSessionToken(wallet.address)}` };
}

/** Registers an account with the fake Horizon; it keeps its sequence number. */
async function fundAccount(
  request: APIRequestContext,
  address: string
): Promise<{ sequence: string }> {
  const response = await request.put(`${HORIZON_URL}/_e2e/accounts/${address}`, {
    data: { balances: [] },
  });
  expect(response.ok()).toBe(true);
  return (await response.json()) as { sequence: string };
}

/**
 * Registers a community with a second co-signer and proposes a payment from
 * its treasury. The app has no form for proposing one, so this uses the API.
 */
async function proposePayment(
  request: APIRequestContext,
  apiUrl: string,
  recipient: string
): Promise<Proposal> {
  const community = await createCommunity(request, apiUrl, createSessionToken(PROPOSER.address), {
    name: `Multisig E2E ${Date.now()}`,
    issuerPublicKey: PROPOSER.address,
    assetCode: 'MSIG',
    assetIssuer: PROPOSER.address,
  });

  const added = await request.post(`${apiUrl}/api/v1/communities/${community.id}/members`, {
    headers: bearer(PROPOSER),
    data: { stellarAddress: COSIGNER.address, role: 'treasurer' },
  });
  expect(added.status()).toBe(201);

  // Both ends of the payment exist on the network, whatever ran before.
  await fundAccount(request, recipient);
  const { sequence } = await fundAccount(request, PROPOSER.address);

  const title = `Pay the well contractor ${Date.now()}`;
  const envelope = buildPaymentEnvelope({
    source: PROPOSER.address,
    destination: recipient,
    amount: 25,
    sequence,
  });
  const proposed = await request.post(`${apiUrl}/api/v1/multisig/community/${community.id}`, {
    headers: bearer(PROPOSER),
    data: {
      action: 'payment',
      title,
      payload: { destination: recipient, amount: '25', asset: 'XLM' },
      transaction_xdr: envelope,
    },
  });
  expect(proposed.status()).toBe(201);
  const { data } = (await proposed.json()) as { data: MultiSigRecord };
  expect(data).toMatchObject({ status: 'pending', current_signatures: 0, required_signatures: 2 });

  return { communityId: community.id, id: data.id, title, envelope };
}

async function readRequest(
  request: APIRequestContext,
  apiUrl: string,
  id: string
): Promise<MultiSigRecord> {
  const response = await request.get(`${apiUrl}/api/v1/multisig/requests/${id}`);
  expect(response.ok()).toBe(true);
  return ((await response.json()) as { data: MultiSigRecord }).data;
}

/** What the network received for this proposal's transaction. */
async function submissionsOf(request: APIRequestContext, proposal: Proposal) {
  const response = await request.get(`${HORIZON_URL}/_e2e/transactions`);
  expect(response.ok()).toBe(true);
  const { records } = (await response.json()) as { records: { envelope: string; hash: string }[] };
  return records.filter((record) => isSameTransaction(record.envelope, proposal.envelope));
}

/** Opens the treasury page in a browser of its own, signed in with a wallet. */
async function openTreasuryAs(
  browser: Browser,
  wallet: E2EWallet,
  communityId: string
): Promise<Page> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await installFreighter(page, wallet);
  await page.goto('/dashboard');
  await page.getByRole('button', { name: 'Connect Freighter' }).click();
  await expect(page.getByText('Connected', { exact: true })).toBeVisible();
  await page.goto(`/communities/${communityId}/treasury`);
  return page;
}

function approvals(page: Page): Locator {
  return page.getByRole('region', { name: 'Treasury approvals' });
}

/** Selects the proposal in the list, which opens its detail. */
async function openProposal(page: Page, title: string): Promise<void> {
  await approvals(page).getByRole('button', { name: title }).click();
  await expect(approvals(page).getByRole('heading', { name: title })).toBeVisible();
}

/** Asserts the open proposal's status badge and signature count. */
async function expectProposal(page: Page, status: string, signatures: number): Promise<void> {
  await expect(approvals(page).getByText(status, { exact: true })).toBeVisible();
  await expect(approvals(page).getByText(`${signatures} of 2 signatures`)).toBeVisible();
}

test.describe('Multisig treasury requests', () => {
  // The stack runs the dev server, which compiles a page on its first request.
  // Do that here, so a cold start does not use up the tests' own time.
  test.beforeAll(async ({ request }) => {
    test.setTimeout(180_000);
    for (const path of ['/dashboard', '/communities/warm-up/treasury']) {
      await request.get(path, { timeout: 90_000 });
    }
  });

  // Each signer has a browser context of their own, which Playwright leaves open.
  test.afterEach(async ({ browser }) => {
    await Promise.all(browser.contexts().map((context) => context.close()));
  });

  test('a payment is proposed, co-signed to its threshold and executed', async ({
    browser,
    request,
    apiUrl,
    memberAddress: recipient,
  }) => {
    const proposal = await proposePayment(request, apiUrl, recipient);

    const proposerPage = await openTreasuryAs(browser, PROPOSER, proposal.communityId);
    await openProposal(proposerPage, proposal.title);
    await expectProposal(proposerPage, 'PENDING', 0);

    // One signature is not enough: the request stays pending.
    await approvals(proposerPage).getByRole('button', { name: 'Approve & Sign' }).click();
    await expect(
      approvals(proposerPage).getByRole('button', { name: 'Already Signed' })
    ).toBeDisabled();
    await expectProposal(proposerPage, 'PENDING', 1);
    await expect(
      approvals(proposerPage).getByRole('button', { name: 'Execute Proposal' })
    ).toHaveCount(0);

    // The second signer's approval reaches the threshold.
    const cosignerPage = await openTreasuryAs(browser, COSIGNER, proposal.communityId);
    await openProposal(cosignerPage, proposal.title);
    await expectProposal(cosignerPage, 'PENDING', 1);
    await approvals(cosignerPage).getByRole('button', { name: 'Approve & Sign' }).click();
    await expectProposal(cosignerPage, 'APPROVED', 2);

    // Reaching the threshold does not send the payment; executing it does.
    expect(await submissionsOf(request, proposal)).toHaveLength(0);
    await approvals(cosignerPage).getByRole('button', { name: 'Execute Proposal' }).click();
    await expectProposal(cosignerPage, 'EXECUTED', 2);

    // The network received the proposed payment once, signed by both.
    const submissions = await submissionsOf(request, proposal);
    expect(submissions).toHaveLength(1);
    expect(signersOf(submissions[0].envelope, [PROPOSER.address, COSIGNER.address])).toEqual([
      PROPOSER.address,
      COSIGNER.address,
    ]);
    await expect(approvals(cosignerPage).getByText(submissions[0].hash)).toBeVisible();
    expect(await readRequest(request, apiUrl, proposal.id)).toMatchObject({
      status: 'executed',
      stellar_tx_hash: submissions[0].hash,
    });

    // The proposer finds it under Executed. Their page still holds the details
    // it loaded earlier and may not refresh them for 15 seconds, so reload it.
    await proposerPage.reload();
    await approvals(proposerPage).getByRole('button', { name: 'Executed', exact: true }).click();
    await openProposal(proposerPage, proposal.title);
    await expectProposal(proposerPage, 'EXECUTED', 2);
  });

  test('a co-signer rejects a payment and it can no longer be approved', async ({
    browser,
    request,
    apiUrl,
    memberAddress: recipient,
  }) => {
    const proposal = await proposePayment(request, apiUrl, recipient);
    const reason = 'The invoice does not match the quote';

    const cosignerPage = await openTreasuryAs(browser, COSIGNER, proposal.communityId);
    await openProposal(cosignerPage, proposal.title);
    await expectProposal(cosignerPage, 'PENDING', 0);

    await approvals(cosignerPage).getByRole('button', { name: 'Reject' }).click();
    await approvals(cosignerPage).getByLabel('Reason for Rejection (Optional)').fill(reason);
    await approvals(cosignerPage).getByRole('button', { name: 'Confirm Rejection' }).click();

    await expectProposal(cosignerPage, 'REJECTED', 0);
    await expect(approvals(cosignerPage).getByText(reason)).toBeVisible();
    for (const name of ['Approve & Sign', 'Execute Proposal', 'Reject']) {
      await expect(approvals(cosignerPage).getByRole('button', { name })).toHaveCount(0);
    }

    // The API refuses a late approval too, and nothing reached the network.
    const late = await request.post(`${apiUrl}/api/v1/multisig/requests/${proposal.id}/approve`, {
      headers: bearer(PROPOSER),
      data: {},
    });
    expect(late.status()).toBe(409);
    expect(await readRequest(request, apiUrl, proposal.id)).toMatchObject({ status: 'rejected' });
    expect(await submissionsOf(request, proposal)).toHaveLength(0);
  });
});
