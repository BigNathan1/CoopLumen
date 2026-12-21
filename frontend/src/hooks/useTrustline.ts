import { useCallback, useState } from 'react';
import { api } from '@/lib/api';
import type { Balance } from '@/hooks/useBalances';

/** Members with less than this much native XLM request a CAP-33 sponsored trustline. */
export const LOW_XLM_THRESHOLD = 1.0;

export interface AddTrustlineInput {
  communityId: string;
  accountPublicKey: string;
  assetCode: string;
  assetIssuer: string;
  limit?: string;
  balances?: Balance[];
}

export interface AddTrustlineResult {
  txHash: string;
  sponsored: boolean;
}

/** Returns true when the member lacks enough native XLM to safely lock a 0.5 XLM trustline reserve. */
export function shouldUseSponsoredReserve(balances?: Balance[]): boolean {
  const native = balances?.find((b) => b.asset_type === 'native');
  const xlm = native ? Number.parseFloat(native.balance) : 0;
  return !Number.isFinite(xlm) || xlm < LOW_XLM_THRESHOLD;
}

/**
 * Establishes a community token trustline. Automatically uses the CAP-33
 * sponsored-reserve endpoint when the member's XLM balance is below
 * {@link LOW_XLM_THRESHOLD}, then signs in Freighter and submits.
 */
export function useTrustline() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const addTrustline = useCallback(
    async (input: AddTrustlineInput): Promise<AddTrustlineResult> => {
      setLoading(true);
      setError(null);

      try {
        const sponsored = shouldUseSponsoredReserve(input.balances);
        const endpoint = sponsored
          ? '/api/v1/trustlines/build-sponsored'
          : '/api/v1/tokens/build-trustline';

        const payload = sponsored
          ? {
              communityId: input.communityId,
              accountPublicKey: input.accountPublicKey,
              assetCode: input.assetCode,
              assetIssuer: input.assetIssuer,
              ...(input.limit ? { limit: input.limit } : {}),
            }
          : {
              accountPublicKey: input.accountPublicKey,
              assetCode: input.assetCode,
              assetIssuer: input.assetIssuer,
              ...(input.limit ? { limit: input.limit } : {}),
            };

        const { xdr } = await api.post<{ xdr: string }>(endpoint, payload);

        const { signTransaction } = await import('@stellar/freighter-api');
        const { signedTxXdr, error: signError } = await signTransaction(xdr);
        if (signError) {
          throw new Error(signError.message);
        }

        const { hash } = await api.post<{ hash: string }>('/api/v1/tokens/submit', {
          signedXdr: signedTxXdr,
        });

        return { txHash: hash, sponsored };
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Failed to establish trustline';
        setError(message);
        throw err instanceof Error ? err : new Error(message);
      } finally {
        setLoading(false);
      }
    },
    []
  );

  return { addTrustline, loading, error };
}
