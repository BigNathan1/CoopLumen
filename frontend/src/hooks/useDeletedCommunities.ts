import useSWR, { mutate } from 'swr';
import { useCallback, useState } from 'react';
import { api } from '@/lib/api';
import { fetcher } from '@/lib/swr';
import type { components } from '@/lib/api-types';

export type DeletedCommunity = components['schemas']['DeletedCommunity'];

export const DELETED_COMMUNITIES_PATH = '/api/v1/communities/deleted';

/**
 * Soft-deleted communities the signed-in admin can still restore. Pass
 * `enabled: false` (e.g. while signed out) to skip the request.
 */
export function useDeletedCommunities(enabled = true) {
  return useSWR<DeletedCommunity[]>(enabled ? DELETED_COMMUNITIES_PATH : null, fetcher, {
    refreshInterval: 0,
  });
}

/**
 * Restores a community via POST /api/v1/communities/:id/restore, then refreshes
 * the "recently deleted" list and any cached community lists.
 */
export function useRestoreCommunity() {
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const restore = useCallback(async (communityId: string): Promise<boolean> => {
    setRestoringId(communityId);
    setError(null);
    try {
      await api.post(`/api/v1/communities/${communityId}/restore`);
      await mutate(
        (key) =>
          typeof key === 'string' &&
          (key === DELETED_COMMUNITIES_PATH || key.startsWith('/api/v1/communities')),
        undefined,
        { revalidate: true }
      );
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to restore community');
      return false;
    } finally {
      setRestoringId(null);
    }
  }, []);

  return { restore, restoringId, error };
}
