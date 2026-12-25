import { useCallback, useEffect, useState } from 'react';
import { isApiError, requestRaw } from '@/lib/api';

export interface DecodedOperation {
  index: number;
  type: string;
  sourceAccount: string | null;
  summary: string;
  destination?: string;
  asset?: string;
  amount?: string;
}

export interface DecodedTransaction {
  envelopeType: 'transaction' | 'feeBumpTransaction';
  hash: string;
  sourceAccount: string;
  fee: string;
  feeXlm: string;
  memo: { type: string; value: string | null };
  operationCount: number;
  operations: DecodedOperation[];
  summary: string;
}

export interface RelatedLoanLink {
  id: string;
  communityId: string | null;
}

export interface RelatedProposalLink {
  id: string;
  title: string;
  communityId: string;
}

export interface TransactionRelatedLinks {
  loans: RelatedLoanLink[];
  proposals: RelatedProposalLink[];
}

export interface TransactionDetailRecord {
  id?: string;
  hash: string;
  ledger?: number;
  created_at?: string;
  source_account?: string;
  fee_charged?: string;
  max_fee?: string;
  successful?: boolean;
  pending?: boolean;
  memo_type?: string;
  memo?: string;
  operation_count?: number;
  envelope_xdr?: string;
}

export interface UseTransactionDetailResult {
  transaction: TransactionDetailRecord | null;
  decoded: DecodedTransaction | null;
  related: TransactionRelatedLinks;
  isLoading: boolean;
  isNotFound: boolean;
  isPending: boolean;
  error: string | null;
  retry: () => void;
}

const EMPTY_RELATED: TransactionRelatedLinks = { loans: [], proposals: [] };

function isPendingRecord(record: TransactionDetailRecord | null): boolean {
  if (!record) return false;
  if (record.pending === true) return true;
  if (record.successful === undefined) return true;
  return false;
}

/** Loads a single Stellar transaction and its optional decoded operations and community links. */
export function useTransactionDetail(hash: string): UseTransactionDetailResult {
  const [transaction, setTransaction] = useState<TransactionDetailRecord | null>(null);
  const [decoded, setDecoded] = useState<DecodedTransaction | null>(null);
  const [related, setRelated] = useState<TransactionRelatedLinks>(EMPTY_RELATED);
  const [isLoading, setIsLoading] = useState(true);
  const [isNotFound, setIsNotFound] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  const retry = useCallback(() => {
    setAttempt((value) => value + 1);
  }, []);

  useEffect(() => {
    let active = true;

    async function load() {
      setIsLoading(true);
      setIsNotFound(false);
      setError(null);
      setTransaction(null);
      setDecoded(null);
      setRelated(EMPTY_RELATED);

      try {
        const envelope = await requestRaw<TransactionDetailRecord>(
          'GET',
          `/api/v1/transactions/${encodeURIComponent(hash)}`
        );
        if (!active) return;

        setTransaction(envelope.data);
        const meta = envelope.meta as
          | { decoded?: DecodedTransaction; related?: TransactionRelatedLinks }
          | undefined;
        setDecoded(meta?.decoded ?? null);
        setRelated({
          loans: meta?.related?.loans ?? [],
          proposals: meta?.related?.proposals ?? [],
        });
      } catch (err) {
        if (!active) return;
        if (isApiError(err) && err.status === 404) {
          setIsNotFound(true);
          setError('Transaction not found.');
        } else {
          setError(err instanceof Error ? err.message : 'Could not load transaction details.');
        }
      } finally {
        if (active) setIsLoading(false);
      }
    }

    if (hash) {
      void load();
    } else {
      setIsLoading(false);
      setIsNotFound(true);
      setError('Transaction not found.');
    }

    return () => {
      active = false;
    };
  }, [hash, attempt]);

  return {
    transaction,
    decoded,
    related,
    isLoading,
    isNotFound,
    isPending: isPendingRecord(transaction),
    error,
    retry,
  };
}
