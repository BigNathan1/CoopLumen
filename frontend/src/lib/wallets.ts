/**
 * Multi-wallet abstraction backed by `@creit.tech/stellar-wallets-kit`.
 *
 * The kit itself is loaded dynamically inside browser-only helpers so SSR and
 * unit tests that do not exercise non-Freighter wallets never pull in browser
 * extensions or WebUSB/WalletConnect polyfills eagerly.
 */

import { Networks } from '@creit.tech/stellar-wallets-kit/types';

export const WALLET_STORAGE_KEY = 'cooplumen-wallet-id';

export interface WalletOption {
  id: string;
  name: string;
  isMobileFriendly: boolean;
}

export const SUPPORTED_WALLETS: readonly WalletOption[] = [
  { id: 'freighter', name: 'Freighter', isMobileFriendly: false },
  { id: 'lobstr', name: 'LOBSTR', isMobileFriendly: true },
  { id: 'xbull', name: 'xBull', isMobileFriendly: true },
  { id: 'albedo', name: 'Albedo', isMobileFriendly: true },
  { id: 'rabet', name: 'Rabet', isMobileFriendly: false },
  { id: 'wallet-connect', name: 'WalletConnect', isMobileFriendly: true },
] as const;

export const DEFAULT_WALLET_ID = 'freighter';

/**
 * Maps a friendly network name (`TESTNET`, `PUBLIC`, `MAINNET`, `FUTURENET`) to
 * the Stellar Wallets Kit network. Unknown names fall back to testnet.
 */
export function resolveKitNetwork(network: string): Networks {
  const upper = network.toUpperCase();
  if (upper === 'PUBLIC' || upper === 'MAINNET') return Networks.PUBLIC;
  if (upper === 'FUTURENET') return Networks.FUTURENET;
  return Networks.TESTNET;
}

export function isSupportedWalletId(value: unknown): value is string {
  return typeof value === 'string' && SUPPORTED_WALLETS.some((w) => w.id === value);
}

/** Reads the user's last-chosen wallet ID from `localStorage`, defaulting to Freighter. */
export function readStoredWalletId(): string {
  if (typeof window === 'undefined') return DEFAULT_WALLET_ID;
  try {
    const stored = window.localStorage.getItem(WALLET_STORAGE_KEY);
    return isSupportedWalletId(stored) ? stored : DEFAULT_WALLET_ID;
  } catch {
    return DEFAULT_WALLET_ID;
  }
}

/** Persists the user's chosen wallet ID in `localStorage`. */
export function storeWalletId(walletId: string): void {
  if (typeof window === 'undefined' || !isSupportedWalletId(walletId)) return;
  try {
    window.localStorage.setItem(WALLET_STORAGE_KEY, walletId);
  } catch {
    // Ignore storage quota/privacy mode failures.
  }
}

export function clearStoredWalletId(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(WALLET_STORAGE_KEY);
  } catch {
    // Ignore storage failures.
  }
}

let initializedNetwork: string | null = null;

async function ensureKitInitialized(network: string) {
  const { StellarWalletsKit } = await import('@creit.tech/stellar-wallets-kit/sdk');
  const { defaultModules } = await import('@creit.tech/stellar-wallets-kit/modules/utils');
  const passphrase = resolveKitNetwork(network);

  if (initializedNetwork === null) {
    StellarWalletsKit.init({
      modules: defaultModules(),
      network: passphrase,
    });
    initializedNetwork = passphrase;
  } else if (initializedNetwork !== passphrase) {
    StellarWalletsKit.setNetwork(passphrase);
    initializedNetwork = passphrase;
  }

  return StellarWalletsKit;
}

/** Connects a specific wallet ID through Stellar Wallets Kit and returns its account & network. */
export async function connectWithKit(
  walletId: string,
  network: string
): Promise<{ address: string; network: string; networkPassphrase: string }> {
  const kit = await ensureKitInitialized(network);
  // Freighter is registered as `varial` in v2 of Stellar Wallets Kit.
  const kitId = walletId === 'freighter' ? 'varial' : walletId;
  kit.setWallet(kitId);
  const { address } = await kit.getAddress();
  const net = await kit.getNetwork();
  storeWalletId(walletId);
  return {
    address,
    network: net.network,
    networkPassphrase: net.networkPassphrase,
  };
}

/** Signs an authentication challenge message via the active Stellar Wallets Kit wallet. */
export async function signMessageWithKit(
  message: string,
  opts: { address: string; network: string }
): Promise<string> {
  const kit = await ensureKitInitialized(opts.network);
  const { signedMessage } = await kit.signMessage(message, {
    address: opts.address,
    networkPassphrase: resolveKitNetwork(opts.network),
  });
  return signedMessage;
}

/** Signs a transaction envelope XDR via the active Stellar Wallets Kit wallet. */
export async function signTransactionWithKit(
  xdr: string,
  opts: { address?: string; network: string }
): Promise<string> {
  const kit = await ensureKitInitialized(opts.network);
  const { signedTxXdr } = await kit.signTransaction(xdr, {
    address: opts.address,
    networkPassphrase: resolveKitNetwork(opts.network),
  });
  return signedTxXdr;
}

/** Opens Stellar Wallets Kit's built-in wallet picker modal. */
export async function openWalletPickerModal(network: string): Promise<{ address: string }> {
  const kit = await ensureKitInitialized(network);
  return kit.authModal();
}

/** Resets kit initialization state (used by unit tests). */
export function resetKitForTests(): void {
  initializedNetwork = null;
}
