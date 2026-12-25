'use client';

import { useId, useState, type FormEvent } from 'react';
import { z } from 'zod';
import { Alert } from '@/components/ui/Alert';
import { AmountInput } from '@/components/ui/AmountInput';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { Textarea } from '@/components/ui/Textarea';
import { translateFieldErrors } from '@/lib/formErrors';
import { amountSchema, assetCodeSchema, toFieldErrors } from '@/lib/schemas';
import { useTranslation } from '@/hooks/useLocale';
import styles from './TokenIssuanceForm.module.css';

const DESCRIPTION_MAX_LENGTH = 500;

const ASSET_CODE_SHAPE = /^[A-Za-z0-9]{1,12}$/;

export interface TokenIssuanceValues {
  assetCode: string;
  amount: string;
  description?: string;
}

export interface TokenIssuanceFormProps {
  onSubmit: (values: TokenIssuanceValues) => Promise<void> | void;
  issuerPublicKey?: string;
  isLoading?: boolean;
  className?: string;
}

const tokenIssuanceSchema = z.object({
  assetCode: assetCodeSchema,
  amount: amountSchema,
  description: z
    .string()
    .trim()
    .max(
      DESCRIPTION_MAX_LENGTH,
      `Description must be ${DESCRIPTION_MAX_LENGTH} characters or fewer`
    )
    .optional(),
});

export function TokenIssuanceForm({
  onSubmit,
  issuerPublicKey,
  isLoading = false,
  className,
}: TokenIssuanceFormProps) {
  const { t, locale } = useTranslation();
  const amountId = useId();
  const amountHintId = `${amountId}-hint`;

  const [assetCode, setAssetCode] = useState('');
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);

  const trimmedAssetCode = assetCode.trim();
  const amountSuffix = ASSET_CODE_SHAPE.test(trimmedAssetCode) ? trimmedAssetCode : undefined;

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitError(null);

    const parsed = tokenIssuanceSchema.safeParse({
      assetCode,
      amount,
      description: description.trim() || undefined,
    });

    if (!parsed.success) {
      setErrors(translateFieldErrors(toFieldErrors(parsed.error), locale));
      return;
    }

    setErrors({});

    try {
      await onSubmit(parsed.data);
    } catch (error) {
      setSubmitError(
        error instanceof Error && error.message ? error.message : t('tokens.issueTokenError')
      );
    }
  };

  return (
    <Card className={[styles.card, className].filter(Boolean).join(' ')}>
      <div className={styles.header}>
        <h2 className={styles.title}>{t('tokens.issueToken')}</h2>
        <p className={styles.subtitle}>{t('tokens.issueTokenSubtitle')}</p>
      </div>

      {submitError && <Alert variant="error">{submitError}</Alert>}

      <form onSubmit={(event) => void handleSubmit(event)} className={styles.form} noValidate>
        <Input
          label={t('tokens.assetCode')}
          required
          value={assetCode}
          onChange={(event) => setAssetCode(event.target.value)}
          placeholder={t('tokens.assetCodePlaceholder')}
          helperText={t('tokens.assetCodeHelper')}
          error={errors.assetCode}
          maxLength={12}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          disabled={isLoading}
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
            asset={amountSuffix}
            aria-describedby={amountHintId}
            aria-required="true"
            aria-invalid={errors.amount ? true : undefined}
            placeholder={t('tokens.amountPlaceholder')}
            disabled={isLoading}
          />
          <span
            id={amountHintId}
            role={errors.amount ? 'alert' : undefined}
            className={errors.amount ? styles.error : styles.helper}
          >
            {errors.amount ?? t('tokens.amountHelper')}
          </span>
        </div>

        <Textarea
          label={t('tokens.description')}
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          placeholder={t('tokens.descriptionPlaceholder')}
          helperText={t('tokens.descriptionHelper')}
          error={errors.description}
          maxLength={DESCRIPTION_MAX_LENGTH}
          showCount
          rows={3}
          disabled={isLoading}
        />

        {issuerPublicKey && (
          <p className={styles.issuer}>
            {t('tokens.issuingFrom')} <span className={styles.mono}>{issuerPublicKey}</span>
          </p>
        )}

        <div className={styles.actions}>
          <Button
            type="submit"
            variant="primary"
            size="lg"
            isLoading={isLoading}
            loadingLabel={t('tokens.issuingToken')}
          >
            {t('tokens.issueTokenButton')}
          </Button>
        </div>
      </form>
    </Card>
  );
}
