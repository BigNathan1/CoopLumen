/**
 * Resolves the app's configured Stellar network and checks that the connected
 * wallet is on the same one before anything is signed.
 */

export const TESTNET_PASSPHRASE = 'Test SDF Network ; September 2015';
export const PUBLIC_PASSPHRASE = 'Public Global Stellar Network ; September 2015';

/** Friendly network names accepted by the app, mapped to Stellar passphrases. */
export const NETWORK_PASSPHRASES: Record<string, string> = {
  TESTNET: TESTNET_PASSPHRASE,
  PUBLIC: PUBLIC_PASSPHRASE,
  MAINNET: PUBLIC_PASSPHRASE,
};

/** The network the app is built for, upper-cased (`TESTNET` by default). */
export function configuredNetwork(): string {
  return (process.env.NEXT_PUBLIC_STELLAR_NETWORK ?? 'TESTNET').toUpperCase();
}

/** Returns the passphrase for a network name, or the input if it already is one. */
export function resolveNetworkPassphrase(network: string = configuredNetwork()): string {
  return NETWORK_PASSPHRASES[network.trim().toUpperCase()] ?? network;
}

function networkLabel(network: string): string {
  const upper = network.toUpperCase();
  return upper === 'PUBLIC' ? 'MAINNET' : upper;
}

type GetNetworkDetails = () => Promise<{
  network?: string;
  networkPassphrase?: string;
  error?: { message: string } | string;
}>;

/**
 * Throws a clear error when the wallet is on a different network than the app
 * expects, and returns the expected passphrase for `signTransaction`.
 */
export async function assertWalletNetwork(
  getNetworkDetails: GetNetworkDetails | undefined,
  network: string = configuredNetwork()
): Promise<string> {
  const expectedPassphrase = resolveNetworkPassphrase(network);
  if (typeof getNetworkDetails !== 'function') return expectedPassphrase;

  const wallet = await getNetworkDetails();
  if (wallet.error) {
    throw new Error(typeof wallet.error === 'string' ? wallet.error : wallet.error.message);
  }
  if (wallet.networkPassphrase && wallet.networkPassphrase !== expectedPassphrase) {
    const actualLabel = wallet.network || 'a different network';
    throw new Error(
      `Wrong network: Freighter is connected to ${actualLabel}, but this app expects ${networkLabel(network)}. Switch networks in Freighter before signing.`
    );
  }
  return expectedPassphrase;
}
