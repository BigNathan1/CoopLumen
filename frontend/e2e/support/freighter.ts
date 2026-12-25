import { createHash, createPrivateKey, sign } from 'node:crypto';
import type { Page } from '@playwright/test';
import { signEnvelope, TESTNET_PASSPHRASE } from './transaction';

/**
 * The address of the suite's wallet.
 *
 * A throwaway key derived from `sha256('cooplumen-e2e-wallet')`. It is never
 * funded and only ever signs for the E2E stack.
 */
export const E2E_WALLET_ADDRESS = 'GCOKLMLBWJ2FOYT4QO45T3RADHFF7CXJ4CBUI2CFOEKW7F5JIE2EQVZ3';

/** A wallet the suite can sign with. Its key is `sha256(seedPhrase)`. */
export interface E2EWallet {
  address: string;
  seedPhrase: string;
}

/** The wallet {@link installFreighter} uses unless a spec asks for another. */
export const E2E_WALLET: E2EWallet = {
  address: E2E_WALLET_ADDRESS,
  seedPhrase: 'cooplumen-e2e-wallet',
};

/** A second person's wallet, for flows that need more than one signer. */
export const E2E_COSIGNER_WALLET: E2EWallet = {
  address: 'GAA3LNR6FPRHMHOQI67VJS7B6D6H2PS5G5FJQ6EBRTHELPPRBHA2RP3T',
  seedPhrase: 'cooplumen-e2e-cosigner',
};

/** DER prefix that wraps a raw 32-byte Ed25519 seed as a PKCS#8 private key. */
const PKCS8_ED25519_PREFIX_HEX = '302e020100300506032b657004220420';

/** Signs bytes with the wallet's Ed25519 key. */
function signBytes(wallet: E2EWallet, data: Buffer): Buffer {
  const seed = createHash('sha256').update(wallet.seedPhrase).digest();
  const key = createPrivateKey({
    key: Buffer.concat([Buffer.from(PKCS8_ED25519_PREFIX_HEX, 'hex'), seed]),
    format: 'der',
    type: 'pkcs8',
  });
  return sign(null, data, key);
}

/**
 * Stands in for the Freighter extension.
 *
 * `@stellar/freighter-api` talks to the extension by posting
 * `FREIGHTER_EXTERNAL_MSG_REQUEST` messages to the page and waiting for a
 * `FREIGHTER_EXTERNAL_MSG_RESPONSE`. This answers those messages the way an
 * unlocked extension would after the user approves, so the app runs its real
 * connect and sign-in code: the backend issues a real challenge, the wallet
 * signs it with a real key, and the backend verifies the signature.
 *
 * The site starts out not allowed, so the app shows its connect button; once
 * connected, the grant survives page loads the way the extension's does.
 */
export async function installFreighter(page: Page, wallet = E2E_WALLET): Promise<void> {
  // Messages are signed the way `signMessage` does (Ed25519, base64), and
  // transactions the way `signTransaction` does (the envelope plus a signature).
  await page.exposeFunction('__e2eFreighterSign', (message: string) =>
    signBytes(wallet, Buffer.from(message, 'utf8')).toString('base64')
  );
  await page.exposeFunction('__e2eFreighterSignTransaction', (envelope: string) =>
    signEnvelope(envelope, wallet.address, (hash) => signBytes(wallet, hash))
  );
  await page.addInitScript(
    ({ address, passphrase }) => {
      const { __e2eFreighterSign: sign, __e2eFreighterSignTransaction: signTransaction } =
        window as unknown as Record<string, (input: string) => Promise<string>>;
      // Freighter remembers a site's grant, so the app reconnects on the next
      // page load. Session storage is fresh for every test's browser context.
      const GRANT_KEY = 'e2e-freighter-allowed';
      const WALLET_KEY = 'cooplumen-wallet-id';
      try {
        window.localStorage.setItem(WALLET_KEY, 'freighter');
      } catch {
        // Ignore restricted storage contexts.
      }
      const isGranted = () => window.sessionStorage.getItem(GRANT_KEY) === 'true';
      const grant = () => window.sessionStorage.setItem(GRANT_KEY, 'true');

      window.addEventListener('message', (event: MessageEvent) => {
        const request = event.data as {
          source?: string;
          type?: string;
          messageId?: number;
          blob?: string;
          transactionXdr?: string;
        };
        if (event.source !== window || request?.source !== 'FREIGHTER_EXTERNAL_MSG_REQUEST') {
          return;
        }

        const respond = (payload: Record<string, unknown>) =>
          window.postMessage(
            // The library matches replies on `messagedId` (sic).
            {
              source: 'FREIGHTER_EXTERNAL_MSG_RESPONSE',
              messagedId: request.messageId,
              ...payload,
            },
            window.location.origin
          );

        switch (request.type) {
          case 'REQUEST_CONNECTION_STATUS':
            respond({ isConnected: true });
            break;
          case 'REQUEST_ALLOWED_STATUS':
            respond({ isAllowed: isGranted() });
            break;
          case 'SET_ALLOWED_STATUS':
          case 'REQUEST_ACCESS':
            grant();
            respond({ isAllowed: true, publicKey: address });
            break;
          case 'REQUEST_PUBLIC_KEY':
            grant();
            respond({ publicKey: address });
            break;
          case 'REQUEST_NETWORK_DETAILS':
            respond({
              networkDetails: {
                network: 'TESTNET',
                networkName: 'Test Net',
                networkUrl: 'https://horizon-testnet.stellar.org',
                networkPassphrase: passphrase,
              },
            });
            break;
          case 'SUBMIT_BLOB':
            void sign(request.blob ?? '').then((signedBlob) =>
              respond({ signedBlob, signerAddress: address })
            );
            break;
          case 'SUBMIT_TRANSACTION':
            void signTransaction(request.transactionXdr ?? '').then((signedTransaction) =>
              respond({ signedTransaction, signerAddress: address })
            );
            break;
          default:
            respond({
              apiError: { code: -1, message: `Not supported in the E2E wallet: ${request.type}` },
            });
        }
      });
    },
    { address: wallet.address, passphrase: TESTNET_PASSPHRASE }
  );
}
