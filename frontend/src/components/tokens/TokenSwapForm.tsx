'use client';

import { useId, useState } from 'react';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { LoadingSkeleton } from '@/components/ui/LoadingSkeleton';
import { requestRaw } from '@/lib/api';
import styles from './TokenSwapForm.module.css';

export interface SwapPathAsset {
  assetType: string;
  assetCode?: string;
  assetIssuer?: string;
}

export interface SwapQuote {
  sourceAsset: { code: string; issuer?: string };
  destAsset: { code: string; issuer?: string };
  sourceAmount: string;
  destinationAmount: string;
  minDestinationAmount: string;
  slippageBps: number;
  path: SwapPathAsset[];
}

export interface TokenSwapFormProps {
  assetCode: string;
  assetIssuer: string;
  senderPublicKey: string;
  onBuiltXdr?: (xdr: string, quote: SwapQuote) => Promise<void> | void;
}

type Direction = 'token_to_xlm' | 'xlm_to_token';

/** Swap form for converting between a community token and XLM using strict-send DEX paths. */
export function TokenSwapForm({
  assetCode,
  assetIssuer,
  senderPublicKey,
  onBuiltXdr,
}: TokenSwapFormProps) {
  const [direction, setDirection] = useState<Direction>('token_to_xlm');
  const [amount, setAmount] = useState('');
  const [slippageBps, setSlippageBps] = useState(50);
  const [quote, setQuote] = useState<SwapQuote | null>(null);
  const [noMarket, setNoMarket] = useState(false);
  const [isQuoting, setIsQuoting] = useState(false);
  const [isBuilding, setIsBuilding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const amountId = useId();
  const slippageId = useId();

  const source =
    direction === 'token_to_xlm'
      ? { code: assetCode, issuer: assetIssuer }
      : { code: 'XLM', issuer: undefined };
  const dest =
    direction === 'token_to_xlm'
      ? { code: 'XLM', issuer: undefined }
      : { code: assetCode, issuer: assetIssuer };

  const handleGetQuote = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    setNoMarket(false);
    setQuote(null);

    if (!amount.trim() || Number(amount) <= 0) {
      setError('Enter a positive amount to swap.');
      return;
    }

    const params = new URLSearchParams({
      sourceCode: source.code,
      destCode: dest.code,
      amount: amount.trim(),
      slippageBps: String(slippageBps),
    });
    if (source.issuer) params.set('sourceIssuer', source.issuer);
    if (dest.issuer) params.set('destIssuer', dest.issuer);

    setIsQuoting(true);
    try {
      const res = await requestRaw<SwapQuote | null>(
        'GET',
        `/api/v1/tokens/swap/quote?${params.toString()}`
      );
      if (!res.data) {
        setNoMarket(true);
        return;
      }
      setQuote(res.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not fetch swap quote.');
    } finally {
      setIsQuoting(false);
    }
  };

  const handleBuildSwap = async () => {
    if (!quote) return;
    setIsBuilding(true);
    setError(null);
    setSuccess(null);
    try {
      const res = await requestRaw<{ xdr: string }>('POST', '/api/v1/tokens/swap/build', {
        body: {
          senderPublicKey,
          sourceCode: quote.sourceAsset.code,
          ...(quote.sourceAsset.issuer && { sourceIssuer: quote.sourceAsset.issuer }),
          destCode: quote.destAsset.code,
          ...(quote.destAsset.issuer && { destIssuer: quote.destAsset.issuer }),
          amount: quote.sourceAmount,
          destMin: quote.minDestinationAmount,
          path: quote.path,
        },
      });
      await onBuiltXdr?.(res.data.xdr, quote);
      setSuccess(
        `Swap transaction ready: min received ${quote.minDestinationAmount} ${quote.destAsset.code}.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not build swap transaction.');
    } finally {
      setIsBuilding(false);
    }
  };

  return (
    <section className={styles.card} aria-label="Swap tokens">
      <h2 className={styles.heading}>Swap {assetCode} / XLM</h2>

      <form onSubmit={(e) => void handleGetQuote(e)} className={styles.field}>
        <div className={styles.row}>
          <Button
            type="button"
            variant={direction === 'token_to_xlm' ? 'primary' : 'secondary'}
            size="sm"
            onClick={() => {
              setDirection('token_to_xlm');
              setQuote(null);
              setNoMarket(false);
            }}
          >
            {assetCode} → XLM
          </Button>
          <Button
            type="button"
            variant={direction === 'xlm_to_token' ? 'primary' : 'secondary'}
            size="sm"
            onClick={() => {
              setDirection('xlm_to_token');
              setQuote(null);
              setNoMarket(false);
            }}
          >
            XLM → {assetCode}
          </Button>
        </div>

        <label htmlFor={amountId} className={styles.label}>
          Amount ({source.code})
        </label>
        <input
          id={amountId}
          type="text"
          inputMode="decimal"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          placeholder="10.0"
          className={styles.input}
        />

        <label htmlFor={slippageId} className={styles.label}>
          Max slippage
        </label>
        <select
          id={slippageId}
          value={slippageBps}
          onChange={(e) => setSlippageBps(Number(e.target.value))}
          className={styles.select}
        >
          <option value={50}>0.5%</option>
          <option value={100}>1%</option>
          <option value={200}>2%</option>
        </select>

        <Button type="submit" isLoading={isQuoting} loadingLabel="Fetching quote…">
          Get quote
        </Button>
      </form>

      {isQuoting && <LoadingSkeleton variant="text" count={2} label="Loading swap quote" />}

      {error && (
        <Alert variant="error" title="Swap error">
          {error}
        </Alert>
      )}

      {success && <Alert variant="success">{success}</Alert>}

      {noMarket && !isQuoting && (
        <EmptyState
          title="No market available"
          message={`There are no DEX liquidity paths to swap ${source.code} for ${dest.code} right now.`}
        />
      )}

      {quote && !isQuoting && (
        <div className={styles.quoteBox}>
          <span>
            Estimated received: {quote.destinationAmount} {quote.destAsset.code}
          </span>
          <span className={styles.muted}>
            Minimum received ({(quote.slippageBps / 100).toFixed(2)}% slippage):{' '}
            {quote.minDestinationAmount} {quote.destAsset.code}
          </span>
          <Button
            type="button"
            variant="primary"
            isLoading={isBuilding}
            loadingLabel="Building swap…"
            onClick={() => void handleBuildSwap()}
          >
            Sign swap
          </Button>
        </div>
      )}
    </section>
  );
}
