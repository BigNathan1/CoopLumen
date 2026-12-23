import useSWR from 'swr';
import { fetcher } from '@/lib/swr';

/** Shape returned by GET /api/v1/analytics/:communityId. */
export interface CommunityLoanAnalytics {
  community_id: string;
  asset_code: string | null;
  total_loans: number;
  active_loans: number;
  repaid_loans: number;
  defaulted_loans: number;
  /** Decimal strings, to keep Stellar's 7-decimal precision. */
  total_disbursed: string;
  total_repaid: string;
  total_outstanding: string;
  /** Repaid over closed loans, 0..1, or null when no loan has closed. */
  repayment_rate: number | null;
}

/** Loan totals for a community. Pass an empty id to defer the request. */
export function useCommunityAnalytics(communityId: string) {
  return useSWR<CommunityLoanAnalytics>(
    communityId ? `/api/v1/analytics/${encodeURIComponent(communityId)}` : null,
    fetcher
  );
}
