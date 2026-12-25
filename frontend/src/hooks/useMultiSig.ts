import useSWR from 'swr';
import { requestRaw } from '@/lib/api';
import { fetcher } from '@/lib/swr';

export type MultiSigAction =
  | 'payment'
  | 'token_issue'
  | 'trustline'
  | 'settings_update'
  | 'member_role_change'
  | 'signer_update'
  | 'clawback_recovery';

export type MultiSigStatus =
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'executed'
  | 'expired'
  | 'cancelled';

export interface MultiSigSignerStatus {
  address: string;
  role?: string;
  signed: boolean;
  signed_at?: string | null;
}

/** One co-signer approval, as returned by `GET /api/v1/multisig/requests/:id`. */
export interface MultiSigApproval {
  signer_address: string;
  approved_at: string;
}

export interface MultiSigRequest {
  id: string;
  community_id: string;
  proposer_address: string;
  action: MultiSigAction;
  title: string;
  description: string | null;
  payload: Record<string, unknown>;
  transaction_xdr: string | null;
  required_signatures: number;
  current_signatures: number;
  status: MultiSigStatus;
  stellar_tx_hash: string | null;
  rejection_reason: string | null;
  /** Who rejected the request, or withdrew it when they are the proposer. */
  rejected_by?: string | null;
  expires_at: string | null;
  executed_at: string | null;
  created_at: string;
  updated_at: string;
  signers?: MultiSigSignerStatus[];
  /** Present on the single-request endpoint only. */
  approvals?: MultiSigApproval[];
}

export interface MultiSigFilters {
  status?: MultiSigStatus;
  page?: number;
  limit?: number;
}

export interface CreateMultiSigInput {
  action: MultiSigAction;
  title: string;
  description?: string;
  payload?: Record<string, unknown>;
  transaction_xdr?: string;
  required_signatures?: number;
  /** Ignored by the API, which always uses the signed-in account. */
  proposer_address?: string;
  expires_at?: string;
}

/** Multi-sig requests for a community, with create, approve, reject and execute actions. */
export function useMultiSig(communityId?: string | null, filters: MultiSigFilters = {}) {
  const query = new URLSearchParams();
  if (filters.status) query.set('status', filters.status);
  if (filters.page) query.set('page', String(filters.page));
  if (filters.limit) query.set('limit', String(filters.limit));

  const queryString = query.toString() ? `?${query.toString()}` : '';
  const url = communityId ? `/api/v1/multisig/community/${communityId}${queryString}` : null;

  const { data, error, isLoading, mutate } = useSWR<MultiSigRequest[]>(url, fetcher, {
    refreshInterval: 15_000,
  });

  const createRequest = async (input: CreateMultiSigInput): Promise<MultiSigRequest> => {
    if (!communityId) throw new Error('Community ID is required to create a multisig request');
    const res = await requestRaw<MultiSigRequest>(
      'POST',
      `/api/v1/multisig/community/${communityId}`,
      {
        body: input,
      }
    );
    await mutate();
    return res.data;
  };

  const approveRequest = async (id: string, signedXdr?: string): Promise<MultiSigRequest> => {
    const res = await requestRaw<MultiSigRequest>(
      'POST',
      `/api/v1/multisig/requests/${id}/approve`,
      {
        body: { signed_xdr: signedXdr },
      }
    );
    await mutate();
    return res.data;
  };

  const rejectRequest = async (id: string, reason?: string): Promise<MultiSigRequest> => {
    const res = await requestRaw<MultiSigRequest>(
      'POST',
      `/api/v1/multisig/requests/${id}/reject`,
      {
        body: { reason },
      }
    );
    await mutate();
    return res.data;
  };

  /**
   * Without a hash the API submits the request's co-signed transaction to the
   * network. With one, it records a transaction already submitted elsewhere,
   * after checking it is this request's transaction and it succeeded.
   */
  const executeRequest = async (id: string, stellarTxHash?: string): Promise<MultiSigRequest> => {
    const res = await requestRaw<MultiSigRequest>(
      'POST',
      `/api/v1/multisig/requests/${id}/execute`,
      {
        body: stellarTxHash ? { stellar_tx_hash: stellarTxHash } : {},
      }
    );
    await mutate();
    return res.data;
  };

  return {
    requests: data ?? [],
    isLoading,
    error,
    mutate,
    createRequest,
    approveRequest,
    rejectRequest,
    executeRequest,
  };
}

/**
 * One multisig request with its approvals. Co-signers must sign the latest
 * stored transaction (which already carries earlier signatures), so the
 * detail view reads it from here rather than from the list.
 */
export function useMultiSigRequest(id?: string | null) {
  const { data, error, isLoading, mutate } = useSWR<MultiSigRequest>(
    id ? `/api/v1/multisig/requests/${id}` : null,
    fetcher,
    { refreshInterval: 15_000 }
  );
  return { request: data ?? null, error, isLoading, mutate };
}
