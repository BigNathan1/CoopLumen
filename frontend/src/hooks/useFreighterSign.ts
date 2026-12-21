import { useState, useCallback, useRef } from 'react';
import { isConnected, isAllowed, signTransaction } from '@stellar/freighter-api';

const DEFAULT_NETWORK = process.env.NEXT_PUBLIC_STELLAR_NETWORK ?? 'TESTNET';

/**
 * `signTransaction`'s v6 API dropped the `network` name shorthand v2 had in
 * favor of requiring the passphrase directly, so the friendly network name
 * this hook accepts is resolved to Stellar's well-known passphrase here.
 */
const NETWORK_PASSPHRASES: Record<string, string> = {
  TESTNET: 'Test SDF Network ; September 2015',
  PUBLIC: 'Public Global Stellar Network ; September 2015',
};

export interface PendingTransactionReview {
  xdr: string;
  network: string;
}

export interface UseFreighterSignResult {
  /** Initiates the signing flow. Accepts an optional XDR override. */
  sign: (overrideXdr?: string, network?: string) => Promise<string>;
  /**
   * Opens a review step (`pendingReview`) so the UI can show a decoded summary
   * before calling Freighter. Resolves with the signed XDR after `confirmSign()`
   * or rejects if `cancelSign()` is called.
   */
  requestSign: (overrideXdr?: string, network?: string) => Promise<string>;
  /** Confirms the pending review and opens Freighter to sign. */
  confirmSign: () => Promise<string | undefined>;
  /** Cancels the pending review without opening Freighter. */
  cancelSign: () => void;
  /** Transaction currently awaiting user confirmation, or `null`. */
  pendingReview: PendingTransactionReview | null;
  isSigning: boolean;
  error: Error | null;
}

/**
 * Encapsulates the Freighter wallet signing flow, including an optional
 * pre-sign review step for decoded transaction confirmation.
 */
export function useFreighterSign(defaultXdr?: string): UseFreighterSignResult {
  const [isSigning, setIsSigning] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [pendingReview, setPendingReview] = useState<PendingTransactionReview | null>(null);
  const resolverRef = useRef<{
    resolve: (signedXdr: string) => void;
    reject: (reason: Error) => void;
  } | null>(null);

  const sign = useCallback(
    async (overrideXdr?: string, network: string = DEFAULT_NETWORK) => {
      const targetXdr = overrideXdr || defaultXdr;

      setIsSigning(true);
      setError(null);

      try {
        if (!targetXdr) {
          throw new Error('No XDR provided for signing.');
        }

        const { isConnected: connected } = await isConnected();
        if (!connected) {
          throw new Error('Freighter is not connected or installed.');
        }

        const { isAllowed: allowed } = await isAllowed();
        if (!allowed) {
          throw new Error('Freighter is not authorized for this application.');
        }

        const { signedTxXdr, error: signError } = await signTransaction(targetXdr, {
          networkPassphrase: NETWORK_PASSPHRASES[network] ?? network,
        });
        if (signError) {
          throw new Error(signError.message);
        }
        return signedTxXdr;
      } catch (err: unknown) {
        const errorObj =
          err instanceof Error ? err : new Error(String(err) || 'Failed to sign transaction');
        setError(errorObj);
        throw errorObj;
      } finally {
        setIsSigning(false);
      }
    },
    [defaultXdr]
  );

  const requestSign = useCallback(
    (overrideXdr?: string, network: string = DEFAULT_NETWORK): Promise<string> => {
      const targetXdr = overrideXdr || defaultXdr;
      if (!targetXdr) {
        const err = new Error('No XDR provided for signing.');
        setError(err);
        return Promise.reject(err);
      }

      if (resolverRef.current) {
        resolverRef.current.reject(new Error('Transaction signing request was replaced.'));
        resolverRef.current = null;
      }

      setError(null);
      setPendingReview({ xdr: targetXdr, network });

      return new Promise<string>((resolve, reject) => {
        resolverRef.current = { resolve, reject };
      });
    },
    [defaultXdr]
  );

  const confirmSign = useCallback(async (): Promise<string | undefined> => {
    const review = pendingReview;
    const pending = resolverRef.current;
    if (!review) return undefined;

    setPendingReview(null);
    resolverRef.current = null;

    try {
      const signedXdr = await sign(review.xdr, review.network);
      pending?.resolve(signedXdr);
      return signedXdr;
    } catch (err: unknown) {
      const errorObj =
        err instanceof Error ? err : new Error(String(err) || 'Failed to sign transaction');
      pending?.reject(errorObj);
      throw errorObj;
    }
  }, [pendingReview, sign]);

  const cancelSign = useCallback(() => {
    const pending = resolverRef.current;
    resolverRef.current = null;
    setPendingReview(null);
    pending?.reject(new Error('Transaction signing was cancelled.'));
  }, []);

  return { sign, requestSign, confirmSign, cancelSign, pendingReview, isSigning, error };
}
