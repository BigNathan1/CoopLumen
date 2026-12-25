import { useCallback, useState } from 'react';
import useSWR from 'swr';
import { api, ApiError } from '@/lib/api';
import { fetcher } from '@/lib/swr';

/**
 * Minimum polling interval for notification revalidation. Matches the 30-second
 * ceiling so header instances never hammer the notifications endpoint.
 */
export const NOTIFICATIONS_POLL_INTERVAL_MS = 30_000;

/** Default number of recent notifications requested for the header inbox. */
export const DEFAULT_NOTIFICATIONS_LIMIT = 20;

export type NotificationType =
  | 'loan_request'
  | 'loan_funded'
  | 'loan_repayment'
  | 'loan_overdue'
  | 'loan_defaulted'
  | 'member_added'
  | 'token_issued'
  | 'payment_received'
  | 'proposal_created'
  | 'proposal_passed'
  | 'proposal_rejected';

export interface Notification {
  id: string;
  stellar_address: string;
  community_id: string | null;
  type: NotificationType | string;
  title: string;
  body: string | null;
  metadata: Record<string, unknown> | null;
  read_at: string | null;
  created_at: string;
}

export interface UseNotificationsOptions {
  /** When false (e.g. no wallet connected), defers fetching and disables polling. */
  enabled?: boolean;
  /** Maximum number of recent notifications to fetch (defaults to 20). */
  limit?: number;
}

export interface UseNotificationsResult {
  notifications: Notification[];
  unreadCount: number;
  isLoading: boolean;
  isValidating: boolean;
  error: unknown;
  /**
   * False once the server answers 404 for the notifications endpoint (the API
   * is not deployed yet): polling stops and the inbox hides itself.
   */
  available: boolean;
  actionError: string | null;
  markingAll: boolean;
  markRead: (id: string) => Promise<void>;
  markAllRead: () => Promise<void>;
  refresh: () => void;
}

function readMetadataString(
  metadata: Record<string, unknown> | null | undefined,
  ...keys: string[]
): string | null {
  if (!metadata) return null;
  for (const key of keys) {
    const value = metadata[key];
    if (typeof value === 'string' && value.trim().length > 0) {
      return value.trim();
    }
  }
  return null;
}

/**
 * Resolves the destination route for a notification based on its type,
 * community id, and metadata payload (supporting both camelCase and snake_case
 * metadata keys produced by SQL triggers and API handlers).
 */
export function getNotificationHref(notification: Notification): string {
  const communityId =
    notification.community_id ??
    readMetadataString(notification.metadata, 'community_id', 'communityId');
  const loanId = readMetadataString(notification.metadata, 'loan_id', 'loanId');
  const proposalId = readMetadataString(notification.metadata, 'proposal_id', 'proposalId');

  const encodedCommunity = communityId ? encodeURIComponent(communityId) : null;

  if (notification.type.startsWith('loan_') || loanId) {
    if (encodedCommunity) {
      return loanId
        ? `/communities/${encodedCommunity}/loans?loan=${encodeURIComponent(loanId)}`
        : `/communities/${encodedCommunity}/loans`;
    }
    return '/dashboard';
  }

  if (notification.type.startsWith('proposal_') || proposalId) {
    const base = encodedCommunity ? `/communities/${encodedCommunity}/governance` : '/governance';
    return proposalId ? `${base}?proposal=${encodeURIComponent(proposalId)}` : base;
  }

  if (notification.type === 'member_added') {
    return encodedCommunity ? `/communities/${encodedCommunity}/members` : '/communities';
  }

  if (notification.type === 'token_issued') {
    return encodedCommunity ? `/communities/${encodedCommunity}/tokens` : '/dashboard';
  }

  if (notification.type === 'payment_received') {
    return encodedCommunity ? `/communities/${encodedCommunity}/transactions` : '/dashboard';
  }

  return encodedCommunity ? `/communities/${encodedCommunity}` : '/dashboard';
}

/**
 * Fetches the signed-in member's recent notifications via SWR and exposes
 * optimistic helpers to mark a single notification or all notifications read.
 */
export function useNotifications(options: UseNotificationsOptions = {}): UseNotificationsResult {
  const { enabled = true, limit = DEFAULT_NOTIFICATIONS_LIMIT } = options;
  const [markingAll, setMarkingAll] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const [available, setAvailable] = useState(true);

  const key =
    enabled && available
      ? `/api/v1/notifications?limit=${encodeURIComponent(String(limit))}`
      : null;

  const { data, error, isLoading, isValidating, mutate } = useSWR<Notification[]>(key, fetcher, {
    refreshInterval: NOTIFICATIONS_POLL_INTERVAL_MS,
    dedupingInterval: 5_000,
    onError: (err: unknown) => {
      if (err instanceof ApiError && err.status === 404) setAvailable(false);
    },
  });

  const notifications = data ?? [];
  const unreadCount = notifications.reduce(
    (count, item) => (item.read_at === null ? count + 1 : count),
    0
  );

  const markRead = useCallback(
    async (id: string) => {
      if (!key) return;
      const target = data?.find((item) => item.id === id);
      if (target && target.read_at !== null) return;

      setActionError(null);
      const now = new Date().toISOString();

      try {
        await mutate(
          async (current) => {
            const updated = await api.patch<Notification>(
              `/api/v1/notifications/${encodeURIComponent(id)}/read`
            );
            const list = current ?? [];
            return list.map((item) =>
              item.id === id ? { ...item, read_at: updated?.read_at ?? now } : item
            );
          },
          {
            optimisticData: (current) =>
              (current ?? []).map((item) =>
                item.id === id ? { ...item, read_at: item.read_at ?? now } : item
              ),
            rollbackOnError: true,
            revalidate: true,
          }
        );
      } catch (err) {
        setActionError(err instanceof Error ? err.message : 'Failed to mark notification read');
      }
    },
    [data, key, mutate]
  );

  const markAllRead = useCallback(async () => {
    if (!key || unreadCount === 0 || markingAll) return;

    setMarkingAll(true);
    setActionError(null);
    const now = new Date().toISOString();

    try {
      await mutate(
        async (current) => {
          await api.post<{ updated?: number }>('/api/v1/notifications/read-all');
          return (current ?? []).map((item) => ({
            ...item,
            read_at: item.read_at ?? now,
          }));
        },
        {
          optimisticData: (current) =>
            (current ?? []).map((item) => ({
              ...item,
              read_at: item.read_at ?? now,
            })),
          rollbackOnError: true,
          revalidate: true,
        }
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to mark notifications read');
    } finally {
      setMarkingAll(false);
    }
  }, [key, markingAll, mutate, unreadCount]);

  const refresh = useCallback(() => {
    if (!key) return;
    void mutate();
  }, [key, mutate]);

  return {
    notifications,
    unreadCount,
    available,
    isLoading: enabled ? isLoading : false,
    isValidating: enabled ? isValidating : false,
    error,
    actionError,
    markingAll,
    markRead,
    markAllRead,
    refresh,
  };
}
