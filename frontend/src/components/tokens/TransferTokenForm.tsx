'use client';

import { useId, useState, type FormEvent } from 'react';
import { flushSync } from 'react-dom';
import { Alert } from '@/components/ui/Alert';
import { AmountInput } from '@/components/ui/AmountInput';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { Select, type SelectOption } from '@/components/ui/Select';
import { translateFieldErrors } from '@/lib/formErrors';
import { paymentSchema, toFieldErrors } from '@/lib/schemas';
import { useTransferToken } from '@/hooks/useTransferToken';
import { useTranslation } from '@/hooks/useLocale';
import styles from './TransferTokenForm.module.css';

const ADDRESS_PREVIEW_LENGTH = 6;

export interface TransferAsset {
  assetCode: string;
  assetIssuer?: string;
  issuerName?: string;
}

export interface TransferTokenFormProps {
  publicKey: string;
  assets: TransferAsset[];
  onSuccess?: (txHash: string) => void;
  isLoadingAssets?: boolean;
  className?: string;
}

function assetKey(asset: TransferAsset): string {
  return `${asset.assetCode}:${asset.assetIssuer ?? ''}`;
}

function assetLabel(asset: TransferAsset): string {
  return asset.issuerName ? `${asset.assetCode} (${asset.issuerName})` : asset.assetCode;
}

function findAsset(assets: TransferAsset[], key: string): TransferAsset | null {
  return assets.find((asset) => assetKey(asset) === key) ?? null;
}

function shortenAddress(address: string): string {
  if (address.length <= ADDRESS_PREVIEW_LENGTH * 2 + 1) return address;
  return `${address.slice(0, ADDRESS_PREVIEW_LENGTH)}…${address.slice(-ADDRESS_PREVIEW_LENGTH)}`;
}

export function TransferTokenForm({
  publicKey,
  assets,
  onSuccess,
  isLoadingAssets = false,
  className,
}: TransferTokenFormProps) {
  const { t, locale } = useTranslation();
  const amountId = useId();
  const amountHintId = `${amountId}-hint`;

  const [recipient, setRecipient] = useState('');
  const [selectedKey, setSelectedKey] = useState('');
  const [amount, setAmount] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [txHash, setTxHash] = useState<string | null>(null);
  const [stage, setStage] = useState<string | null>(null);
  const { submit, loading } = useTransferToken();

  const options: SelectOption[] = assets.map((asset) => ({
    value: assetKey(asset),
    label: assetLabel(asset),
  }));

  const selectedAsset = findAsset(assets, selectedKey);
  const amountAsset = selectedAsset ? assetLabel(selectedAsset) : undefined;
  const hasAssets = assets.length > 0;

  const announceStage = (message: string | null) => {
    flushSync(() => setStage(message));
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitError(null);
    setTxHash(null);

    const asset = findAsset(assets, selectedKey);

    const parsed = paymentSchema.safeParse({
      senderPublicKey: publicKey,
      destinationPublicKey: recipient.trim(),
      assetCode: asset?.assetCode ?? '',
      assetIssuer: asset?.assetIssuer,
      amount,
    });

    const fieldErrors = parsed.success ? {} : translateFieldErrors(toFieldErrors(parsed.error), locale);

    if (!asset) {
      fieldErrors.assetCode = t('tokens.selectAnAsset');
    }

    if (!parsed.success || !asset) {
      setErrors(fieldErrors);
      setStage(null);
      return;
    }

    setErrors({});

    try {
      const submittedHash = await submit(
        {
          senderPublicKey: parsed.data.senderPublicKey,
          destinationPublicKey: parsed.data.destinationPublicKey,
          assetCode: parsed.data.assetCode,
          assetIssuer: parsed.data.assetIssuer,
          amount: parsed.data.amount,
        },
        announceStage
      );

      setStage(null);
      setTxHash(submittedHash);
      setRecipient('');
      setAmount('');
      onSuccess?.(submittedHash);
    } catch (error) {
      setStage(null);
      setSubmitError(
        error instanceof Error && error.message ? error.message : t('tokens.sendTokensError')
      );
    }
  };

  return (
    <Card className={[styles.card, className].filter(Boolean).join(' ')}>
      <div className={styles.header}>
        <h2 className={styles.title}>{t('tokens.sendTokens')}</h2>
        <p className={styles.subtitle}>
          {t('tokens.sendTokensSubtitle')}
        </p>
      </div>

      {submitError && <Alert variant="error">{submitError}</Alert>}

      {txHash && (
        <Alert variant="success" title={t('tokens.transferSubmitted')}>
          <code className={styles.hash}>{txHash}</code>{' '}
          <a
            href={`https://stellar.expert/explorer/tx/${encodeURIComponent(txHash)}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            {t('tokens.viewOnStellarExpert')}
          </a>
        </Alert>
      )}

      <form onSubmit={(event) => void handleSubmit(event)} className={styles.form} noValidate>
        <Input
          label={t('tokens.recipient')}
          required
          value={recipient}
          onChange={(event) => setRecipient(event.target.value)}
          placeholder={t('tokens.recipientPlaceholder')}
          helperText={t('tokens.recipientHelper')}
          error={errors.destinationPublicKey}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          disabled={!hasAssets}
        />

        <Select
          label={t('tokens.assetCode')}
          required
          options={options}
          value={selectedKey}
          onChange={setSelectedKey}
          placeholder={hasAssets ? t('tokens.selectAsset') : t('tokens.noAssetsAvailable')}
          helperText={t('tokens.assetHelper')}
          error={errors.assetCode}
          disabled={isLoadingAssets || !hasAssets}
        />

        <div className={styles.field}>
          <label htmlFor={amountId} className={styles.label}>
            {t('tokens.amount')}
            <span aria-hidden="true" className={styles.requiredMark}>
              *
            </span>
          </label>
          <AmountInput
            id={amountId}
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            asset={amountAsset}
            aria-describedby={amountHintId}
            aria-required="true"
            aria-invalid={errors.amount ? true : undefined}
            placeholder={t('tokens.amountPlaceholder')}
            disabled={!hasAssets}
          />
          <span
            id={amountHintId}
            role={errors.amount ? 'alert' : undefined}
            className={errors.amount ? styles.error : styles.helper}
          >
            {errors.amount ?? t('tokens.sendAmountHelper')}
          </span>
        </div>

        <p className={styles.sender}>
          {t('tokens.sendingFrom', { key: shortenAddress(publicKey) })}
        </p>

        <div className={styles.actions}>
          <Button
            type="submit"
            variant="primary"
            size="lg"
            isLoading={loading}
            loadingLabel={t('tokens.transferInProgress')}
            disabled={!hasAssets}
          >
            {t('tokens.sendButton')}
          </Button>
        </div>

        <p role="status" aria-live="polite" className={styles.status}>
          {stage ?? ''}
        </p>
      </form>
    </Card>
  );
}
