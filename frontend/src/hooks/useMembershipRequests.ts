import { useCallback, useEffect, useState } from 'react';
import { requestRaw } from '@/lib/api';

export type MembershipRequestStatus = 'pending' | 'approved' | 'declined' | 'withdrawn';

export interface MembershipRequest {
  id: string;
  community_id: string;
  stellar_address: string;
  message: string | null;
  status: MembershipRequestStatus;
  decision_reason: string | null;
  decided_by: string | null;
  decided_at: string | null;
  created_at: string;
  updated_at: string;
}

/** Submits a membership join request for the signed-in user. */
export function useSubmitMembershipRequest(communityId: string) {
  const [request, setRequest] = useState<MembershipRequest | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submitRequest = useCallback(
    async (message?: string): Promise<MembershipRequest | null> => {
      setIsSubmitting(true);
      setError(null);
      try {
        const trimmed = message?.trim();
        const res = await requestRaw<MembershipRequest>(
          'POST',
          `/api/v1/communities/${encodeURIComponent(communityId)}/membership-requests`,
          {
            auth: true,
            body: trimmed ? { message: trimmed } : {},
          }
        );
        setRequest(res.data);
        return res.data;
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to submit membership request.');
        return null;
      } finally {
        setIsSubmitting(false);
      }
    },
    [communityId]
  );

  return { request, isSubmitting, error, submitRequest };
}

/** Loads and manages the admin queue of pending membership requests. */
export function useMembershipRequestsQueue(communityId: string, enabled = true) {
  const [requests, setRequests] = useState<MembershipRequest[]>([]);
  const [isLoading, setIsLoading] = useState(enabled);
  const [error, setError] = useState<string | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!enabled) return;
    setIsLoading(true);
    setError(null);
    try {
      const res = await requestRaw<MembershipRequest[]>(
        'GET',
        `/api/v1/communities/${encodeURIComponent(communityId)}/membership-requests?status=pending`,
        { auth: true }
      );
      setRequests(res.data ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load membership requests.');
    } finally {
      setIsLoading(false);
    }
  }, [communityId, enabled]);

  useEffect(() => {
    void load();
  }, [load]);

  const approve = useCallback(
    async (requestId: string): Promise<boolean> => {
      setActiveId(requestId);
      setError(null);
      try {
        await requestRaw<MembershipRequest>(
          'POST',
          `/api/v1/communities/${encodeURIComponent(communityId)}/membership-requests/${encodeURIComponent(requestId)}/approve`,
          { auth: true }
        );
        setRequests((prev) => prev.filter((item) => item.id !== requestId));
        return true;
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to approve membership request.');
        return false;
      } finally {
        setActiveId(null);
      }
    },
    [communityId]
  );

  const decline = useCallback(
    async (requestId: string, reason: string): Promise<boolean> => {
      setActiveId(requestId);
      setError(null);
      try {
        await requestRaw<MembershipRequest>(
          'POST',
          `/api/v1/communities/${encodeURIComponent(communityId)}/membership-requests/${encodeURIComponent(requestId)}/decline`,
          { auth: true, body: { reason: reason.trim() } }
        );
        setRequests((prev) => prev.filter((item) => item.id !== requestId));
        return true;
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to decline membership request.');
        return false;
      } finally {
        setActiveId(null);
      }
    },
    [communityId]
  );

  return { requests, isLoading, error, activeId, reload: load, approve, decline };
}
