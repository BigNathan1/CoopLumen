import useSWR from 'swr';
import { fetcher } from '@/lib/swr';

export interface Token {
  id: string;
  community_id: string;
  asset_code: string;
  asset_issuer: string;
  distributor_address: string;
  total_supply: string;
  name: string | null;
  description: string | null;
  icon_url: string | null;
  decimals: number | null;
  created_at: string;
  updated_at: string;
}

export interface TokenSupply {
  assetCode: string;
  issuer: string;
  supply: string;
}

export interface TokenHolder {
  account: string;
  balance: string;
}

/** All tokens issued for a community, newest last (as returned by the API). */
export function useCommunityTokens(communityId: string | null | undefined) {
  return useSWR<Token[]>(communityId ? `/api/v1/tokens/${communityId}` : null, fetcher);
}

/** Circulating supply reported by Horizon for a given issued asset. */
export function useTokenSupply(
  assetCode: string | null | undefined,
  issuer: string | null | undefined
) {
  const key =
    assetCode && issuer
      ? `/api/v1/tokens/supply/${encodeURIComponent(assetCode)}/${encodeURIComponent(issuer)}`
      : null;

  return useSWR<TokenSupply>(key, fetcher);
}

/** Accounts currently holding a given issued asset and their balances. */
export function useTokenHolders(
  assetCode: string | null | undefined,
  issuer: string | null | undefined
) {
  const key =
    assetCode && issuer
      ? `/api/v1/tokens/holders/${encodeURIComponent(assetCode)}/${encodeURIComponent(issuer)}`
      : null;

  return useSWR<TokenHolder[]>(key, fetcher);
}
