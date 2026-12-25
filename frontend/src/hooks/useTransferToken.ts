import { useCallback, useRef, useState } from 'react';
import { mutate } from 'swr';
import { api, createIdempotencyKey, getBaseUrl, isApiError } from '@/lib/api';
import { notifyTransactionConfirmed } from '@/lib/webPush';
import { assertWalletNetwork } from '@/lib/walletNetwork';

export interface TransferTokenInput {
  senderPublicKey: string;
  destinationPublicKey: string;
  assetCode: string;
  assetIssuer?: string;
  amount: string;
}

export type TransferProgressHandler = (stage: string | null) => void;

/** True when two inputs describe the same transfer, so one key can cover both. */
function isSameTransfer(a: TransferTokenInput, b: TransferTokenInput): boolean {
  return (
    a.senderPublicKey === b.senderPublicKey &&
    a.destinationPublicKey === b.destinationPublicKey &&
    a.assetCode === b.assetCode &&
    (a.assetIssuer ?? '') === (b.assetIssuer ?? '') &&
    a.amount === b.amount
  );
}

/**
 * Builds, wallet-signs, and submits a Stellar payment transaction.
 *
 * Retries reuse the already-signed envelope and its `Idempotency-Key` (#1086),
 * so a submission whose response was lost replays the first result instead of
 * paying twice. The cache is dropped once the transfer succeeds, and after a
 * client error (a rejected wallet, a bad amount) so the next attempt signs a
 * fresh transaction.
 */
export function useTransferToken() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const retryRef = useRef<{ input: TransferTokenInput; signedXdr: string; key: string } | null>(
    null
  );

  const submit = useCallback(
    async (input: TransferTokenInput, onProgress?: TransferProgressHandler): Promise<string> => {
      setLoading(true);
      setError(null);

      try {
        let signedTxXdr: string;
        let idempotencyKey: string;

        const cached = retryRef.current;
        if (cached && isSameTransfer(cached.input, input)) {
          // Same transfer retried after a lost response: submit the identical
          // envelope with the identical key so the backend replays its result.
          signedTxXdr = cached.signedXdr;
          idempotencyKey = cached.key;
        } else {
          onProgress?.('Building the transfer…');
          const { xdr } = await api.post<{ xdr: string }>('/api/v1/transactions/unsigned', {
            ...input,
            assetIssuer: input.assetIssuer ?? '',
          });

          onProgress?.('Approve the transfer in your wallet…');
          const { signTransaction, getNetworkDetails } = await import('@stellar/freighter-api');
          const networkPassphrase = await assertWalletNetwork(getNetworkDetails);
          const signed = await signTransaction(xdr, { networkPassphrase });
          if (signed.error) {
            throw new Error(signed.error.message);
          }
          signedTxXdr = signed.signedTxXdr;
          idempotencyKey = createIdempotencyKey();
          retryRef.current = { input, signedXdr: signedTxXdr, key: idempotencyKey };
        }

        onProgress?.('Submitting the signed transfer…');
        const { txHash } = await api.post<{ txHash: string }>(
          '/api/v1/tokens/transfer',
          { signedXdr: signedTxXdr },
          { idempotencyKey }
        );
        retryRef.current = null;

        const baseUrl = getBaseUrl();
        const balanceKeys = new Set([
          `${baseUrl}/api/v1/balances/${input.senderPublicKey}`,
          `${baseUrl}/api/v1/balances/${input.destinationPublicKey}`,
        ]);
        await mutate((key) => typeof key === 'string' && balanceKeys.has(key), undefined, {
          revalidate: true,
        });

        void notifyTransactionConfirmed(txHash);

        return txHash;
      } catch (caught) {
        // A 4xx other than the in-flight 409 means the envelope itself is the
        // problem — sign a fresh one on the next attempt.
        if (
          isApiError(caught) &&
          caught.status >= 400 &&
          caught.status < 500 &&
          caught.status !== 409
        ) {
          retryRef.current = null;
        }
        const message =
          caught instanceof Error && caught.message
            ? caught.message
            : 'Could not send this transfer. Please try again.';
        setError(message);
        throw caught instanceof Error && caught.message ? caught : new Error(message);
      } finally {
        onProgress?.(null);
        setLoading(false);
      }
    },
    []
  );

  return { submit, loading, error };
}
