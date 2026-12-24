import { useCallback, useState } from 'react';
import useSWR, { mutate } from 'swr';
import { api, getBaseUrl, isApiError } from '@/lib/api';
import { fetcher } from '@/lib/swr';

/** A single non-native trustline returned by `GET /api/v1/accounts/:publicKey/trustlines`. */
export interface Trustline {
  asset_type: string;
  asset_code?: string;
  asset_issuer?: string;
  balance: string;
  limit?: string;
  is_authorized?: boolean;
  is_authorized_to_maintain_liabilities?: boolean;
  buying_liabilities?: string;
  selling_liabilities?: string;
  last_modified_ledger?: number;
}

export interface AddTrustlineInput {
  accountPublicKey: string;
  assetCode: string;
  assetIssuer: string;
  limit?: string;
  networkPassphrase?: string | null;
}

const DEFAULT_NETWORK = (process.env.NEXT_PUBLIC_STELLAR_NETWORK ?? 'TESTNET').toUpperCase();

const NETWORK_PASSPHRASES: Record<string, string> = {
  TESTNET: 'Test SDF Network ; September 2015',
  PUBLIC: 'Public Global Stellar Network ; September 2015',
  MAINNET: 'Public Global Stellar Network ; September 2015',
};

/**
 * Specific message shown whenever Stellar rejects a trustline because the
 * account does not hold enough XLM for the 0.5 XLM subentry reserve.
 */
export const INSUFFICIENT_RESERVE_MESSAGE =
  'Not enough XLM to cover the 0.5 XLM trustline reserve. Add XLM to your wallet and try again.';

const RESERVE_ERROR_PATTERN =
  /op_low_reserve|tx_insufficient_balance|low reserve|insufficient balance|insufficient xlm|reserve/i;

/**
 * Detects whether an error from building or submitting a trustline transaction
 * indicates insufficient XLM to cover the 0.5 XLM reserve.
 */
export function isInsufficientReserveError(error: unknown): boolean {
  if (isApiError(error)) {
    if (error.status === 402 || error.code === 'INSUFFICIENT_BALANCE') {
      return true;
    }
    return RESERVE_ERROR_PATTERN.test(error.message);
  }

  if (error instanceof Error) {
    return RESERVE_ERROR_PATTERN.test(error.message);
  }

  return false;
}

/** Formats a trustline submission error into a user-facing message. */
export function formatTrustlineError(error: unknown): string {
  if (isInsufficientReserveError(error)) {
    return INSUFFICIENT_RESERVE_MESSAGE;
  }

  if (error instanceof Error && error.message) {
    return error.message;
  }

  return 'Could not enable this token. Please try again.';
}

/**
 * Fetches established non-native trustlines for a Stellar account via
 * `GET /api/v1/accounts/:publicKey/trustlines`.
 */
export function useTrustlines(publicKey: string | null) {
  return useSWR<Trustline[]>(
    publicKey ? `/api/v1/accounts/${publicKey}/trustlines` : null,
    fetcher,
    { refreshInterval: 30_000 }
  );
}

/**
 * Runs the build, Freighter sign, and submit flow to establish a Stellar
 * trustline for a community token, then revalidates trustlines and balances.
 */
export function useAddTrustline() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const addTrustline = useCallback(async (input: AddTrustlineInput): Promise<string> => {
    setLoading(true);
    setError(null);

    try {
      const { accountPublicKey, assetCode, assetIssuer, limit, networkPassphrase } = input;

      const { xdr } = await api.post<{ xdr: string }>('/api/v1/trustlines/build', {
        accountPublicKey,
        assetCode,
        assetIssuer,
        ...(limit !== undefined && { limit }),
      });

      const { signTransaction } = await import('@stellar/freighter-api');
      const passphrase =
        networkPassphrase ?? NETWORK_PASSPHRASES[DEFAULT_NETWORK] ?? NETWORK_PASSPHRASES.TESTNET;
      const { signedTxXdr, error: signError } = await signTransaction(xdr, {
        networkPassphrase: passphrase,
      });

      if (signError || !signedTxXdr) {
        throw new Error(signError?.message ?? 'Freighter declined to sign the trustline.');
      }

      const { hash } = await api.post<{ hash: string }>('/api/v1/transactions/submit', {
        xdr: signedTxXdr,
      });

      const baseUrl = getBaseUrl();
      const trustlinePath = `/api/v1/accounts/${accountPublicKey}/trustlines`;
      const balancePath = `/api/v1/balances/${accountPublicKey}`;
      const keysToRevalidate = new Set([
        trustlinePath,
        `${baseUrl}${trustlinePath}`,
        balancePath,
        `${baseUrl}${balancePath}`,
      ]);

      await mutate((key) => typeof key === 'string' && keysToRevalidate.has(key), undefined, {
        revalidate: true,
      });

      return hash;
    } catch (caught) {
      const message = formatTrustlineError(caught);
      setError(message);
      throw new Error(message);
    } finally {
      setLoading(false);
    }
  }, []);

  const clearError = useCallback(() => {
    setError(null);
  }, []);

  return { addTrustline, loading, error, clearError };
}
