import useSWR from 'swr';
import { fetcher } from '@/lib/swr';
import type { components, paths } from '@/lib/api-types';

export type Community = components['schemas']['Community'];

type CommunitiesQuery = NonNullable<paths['/api/v1/communities']['get']['parameters']['query']>;

export type CommunitiesFilters = Pick<CommunitiesQuery, 'page' | 'limit' | 'search'>;

/** Paginated, optionally-searched list of communities, newest first. */
export function useCommunities(filters: CommunitiesFilters = {}) {
  const params = new URLSearchParams();
  if (filters.page) params.set('page', String(filters.page));
  if (filters.limit) params.set('limit', String(filters.limit));
  if (filters.search) params.set('search', filters.search);

  const query = params.toString();
  const path = query ? `/api/v1/communities?${query}` : '/api/v1/communities';

  return useSWR<Community[]>(path, fetcher);
}

/**
 * A single community by id. Pass an empty string to defer the request (e.g.
 * while a route param is still resolving) — SWR treats a `null` key as "don't
 * fetch".
 */
export function useCommunity(id: string) {
  return useSWR<Community>(id ? `/api/v1/communities/${id}` : null, fetchCommunityDetail);
}

/**
 * The detail route returns `{ community, statistics }` rather than the bare
 * record, so the record is unwrapped here and every caller keeps reading a
 * plain {@link Community}.
 */
async function fetchCommunityDetail(path: string): Promise<Community> {
  const detail = await fetcher<{ community: Community }>(path);
  return detail.community;
}
