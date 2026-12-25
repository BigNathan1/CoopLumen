'use client';

import { useId, useMemo, useState, type FormEvent } from 'react';
import { mutate } from 'swr';
import { Alert } from '@/components/ui/Alert';
import { AmountInput } from '@/components/ui/AmountInput';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { CopyToClipboard } from '@/components/ui/CopyToClipboard';
import { Input } from '@/components/ui/Input';
import { useCommunityMembers } from '@/hooks/useCommunityMembers';
import { useEstimateFee } from '@/hooks/useEstimateFee';
import { useFreighterSign } from '@/hooks/useFreighterSign';
import { useMemberships } from '@/hooks/useMemberships';
import type { Token } from '@/hooks/useTokens';
import { useWallet } from '@/hooks/useWallet';
import { api, isApiError } from '@/lib/api';
import {
  formatAmount,
  formatStroopsAsXlm,
  multiplyDecimalByInt,
  truncateAddress,
} from '@/lib/format';
import { amountSchema } from '@/lib/schemas';
import styles from './TokenAirdropForm.module.css';

const AIRDROP_ROLES = new Set(['admin', 'treasurer']);
const MEMO_MAX_LENGTH = 28;
const STELLAR_KEY_RE = /\bG[A-Z2-7]{55}\b/g;

export interface TokenAirdropFormProps {
  communityId: string;
  token: Token;
}

interface BuildAirdropResponse {
  xdr: string;
  recipientCount: number;
  amount: string;
}

interface SubmitAirdropResponse {
  txHash: string;
}

function readStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
}

/**
 * Extracts member addresses lacking a trustline from an API error payload or
 * Horizon error message, deduplicated in order of appearance.
 */
function extractMissingTrustlines(error: unknown): string[] {
  const found = new Set<string>();

  if (isApiError(error)) {
    const meta = error.meta;
    if (meta) {
      for (const key of [
        'missingTrustlines',
        'membersWithoutTrustline',
        'missingTrustlineAccounts',
      ] as const) {
        for (const addr of readStringArray(meta[key])) {
          found.add(addr);
        }
      }
    }

    const isTrustlineError = /trustline|op_no_trust/i.test(error.message);
    if (isTrustlineError) {
      for (const detail of error.details) {
        for (const match of detail.message.match(STELLAR_KEY_RE) ?? []) {
          found.add(match);
        }
        for (const match of detail.path.match(STELLAR_KEY_RE) ?? []) {
          found.add(match);
        }
      }
    }
  }

  if (error instanceof Error && /trustline|op_no_trust/i.test(error.message)) {
    for (const match of error.message.match(STELLAR_KEY_RE) ?? []) {
      found.add(match);
    }
  }

  return Array.from(found);
}

/**
 * Treasurer/admin form for distributing an equal amount of a community token
 * to every current member in one atomic Freighter-signed transaction.
 */
export function TokenAirdropForm({ communityId, token }: TokenAirdropFormProps) {
  const amountId = useId();
  const [amount, setAmount] = useState('');
  const [memo, setMemo] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [missingTrustlines, setMissingTrustlines] = useState<string[]>([]);
  const [txHash, setTxHash] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const { publicKey, connected, networkMismatch, expectedNetwork } = useWallet();
  const { data: memberships } = useMemberships(connected ? publicKey : null);
  const role = memberships?.find((m) => m.communityId === communityId)?.role;
  const canAirdrop = Boolean(connected && role && AIRDROP_ROLES.has(role));

  const {
    data: members,
    isLoading: isMembersLoading,
    error: membersError,
  } = useCommunityMembers(canAirdrop ? communityId : '', { limit: 100 });

  const memberCount = members?.length ?? 0;
  const operations = useMemo(
    () => Array.from({ length: memberCount }, () => ({ type: 'payment' })),
    [memberCount]
  );
  const { estimatedFee, isLoading: isFeeLoading } = useEstimateFee(operations);
  const { sign, isSigning } = useFreighterSign();

  if (!canAirdrop) {
    return null;
  }

  const busy = isSubmitting || isSigning;
  const trimmedAmount = amount.trim();
  const totalRaw =
    trimmedAmount && memberCount > 0 ? multiplyDecimalByInt(trimmedAmount, memberCount) : null;

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFieldError(null);
    setSubmitError(null);
    setMissingTrustlines([]);
    setTxHash(null);

    const parsedAmount = amountSchema.safeParse(trimmedAmount);
    if (!parsedAmount.success) {
      setFieldError(parsedAmount.error.issues[0]?.message ?? 'Enter a valid positive amount');
      return;
    }

    const trimmedMemo = memo.trim();
    if (trimmedMemo.length > MEMO_MAX_LENGTH) {
      setFieldError(`Memo must be ${MEMO_MAX_LENGTH} characters or fewer`);
      return;
    }

    if (memberCount === 0) {
      setSubmitError('Community has no members to receive the airdrop.');
      return;
    }

    setIsSubmitting(true);
    try {
      const built = await api.post<BuildAirdropResponse>('/api/v1/tokens/build-airdrop', {
        communityId,
        issuerPublicKey: token.asset_issuer,
        amount: parsedAmount.data,
        ...(trimmedMemo ? { memo: trimmedMemo } : {}),
      });

      const signedXdr = await sign(built.xdr);

      const submitted = await api.post<SubmitAirdropResponse>('/api/v1/tokens/submit', {
        signedXdr,
        refreshSupply: {
          assetCode: token.asset_code,
          assetIssuer: token.asset_issuer,
        },
      });

      setTxHash(submitted.txHash);
      setAmount('');
      setMemo('');

      const encodedCode = encodeURIComponent(token.asset_code);
      const encodedIssuer = encodeURIComponent(token.asset_issuer);
      const keysToRefresh = new Set([
        `/api/v1/tokens/${communityId}`,
        `/api/v1/tokens/supply/${encodedCode}/${encodedIssuer}`,
        `/api/v1/tokens/holders/${encodedCode}/${encodedIssuer}`,
      ]);
      await mutate((key) => typeof key === 'string' && keysToRefresh.has(key), undefined, {
        revalidate: true,
      });
    } catch (caught) {
      const missing = extractMissingTrustlines(caught);
      setMissingTrustlines(missing);
      const message =
        caught instanceof Error && caught.message
          ? caught.message
          : 'Could not complete the token airdrop. Please try again.';
      setSubmitError(message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const hasTrustlineError =
    missingTrustlines.length > 0 ||
    (submitError !== null && /trustline|op_no_trust/i.test(submitError));

  return (
    <Card className={styles.card}>
      <div className={styles.header}>
        <h2 className={styles.title}>Airdrop {token.asset_code} to all members</h2>
        <p className={styles.subtitle}>
          Send an equal amount to every current community member in a single atomic transaction.
        </p>
      </div>

      {networkMismatch && (
        <Alert variant="warning" title="Wrong network">
          Switch Freighter to {expectedNetwork} before signing this airdrop.
        </Alert>
      )}

      {isMembersLoading && (
        <div className={styles.state} role="status" aria-live="polite">
          Loading community members…
        </div>
      )}

      {membersError && (
        <Alert variant="error" title="Could not load members">
          Unable to load the community member list.
        </Alert>
      )}

      {txHash && (
        <Alert variant="success" title="Airdrop submitted">
          Transaction hash: <code>{txHash}</code>
        </Alert>
      )}

      {submitError && (
        <Alert
          variant="error"
          title={hasTrustlineError ? 'Members missing trustline' : 'Airdrop failed'}
        >
          <p>{submitError}</p>
          {missingTrustlines.length > 0 && (
            <div className={styles.trustlineList}>
              <p>
                This airdrop is atomic and cannot proceed until these members add a trustline for{' '}
                {token.asset_code}:
              </p>
              <ul>
                {missingTrustlines.map((address) => (
                  <li key={address} className={styles.trustlineItem}>
                    <code title={address}>{truncateAddress(address)}</code>
                    <CopyToClipboard
                      value={address}
                      label="Copy address"
                      copiedLabel="Copied"
                      className={styles.copyButton}
                    />
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Alert>
      )}

      <form onSubmit={handleSubmit} className={styles.form} noValidate>
        <div className={styles.field}>
          <label htmlFor={amountId} className={styles.label}>
            Amount per member
          </label>
          <AmountInput
            id={amountId}
            value={amount}
            onChange={(event) => {
              setAmount(event.target.value);
              if (fieldError) setFieldError(null);
            }}
            asset={token.asset_code}
            placeholder="0.00"
            disabled={busy}
            aria-invalid={Boolean(fieldError)}
          />
          {fieldError && (
            <p className={styles.fieldError} role="alert">
              {fieldError}
            </p>
          )}
        </div>

        <Input
          label="Memo (optional)"
          value={memo}
          onChange={(e) => setMemo(e.target.value)}
          placeholder="e.g. Monthly grant"
          maxLength={MEMO_MAX_LENGTH}
          disabled={busy}
        />

        <dl className={styles.preview} aria-label="Airdrop preview">
          <div className={styles.previewRow}>
            <dt>Members</dt>
            <dd>{isMembersLoading ? 'Loading…' : memberCount}</dd>
          </div>
          <div className={styles.previewRow}>
            <dt>Total distribution</dt>
            <dd>
              {totalRaw !== null
                ? `${formatAmount(totalRaw)} ${token.asset_code}`
                : `0 ${token.asset_code}`}
            </dd>
          </div>
          <div className={styles.previewRow}>
            <dt>Estimated network fee</dt>
            <dd>
              {isFeeLoading ? 'Estimating…' : estimatedFee ? formatStroopsAsXlm(estimatedFee) : '—'}
            </dd>
          </div>
        </dl>

        <Button
          type="submit"
          isLoading={busy}
          disabled={busy || isMembersLoading || Boolean(networkMismatch)}
        >
          {busy ? 'Airdropping…' : `Airdrop ${token.asset_code}`}
        </Button>
      </form>
    </Card>
  );
}
