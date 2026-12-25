'use client';

import { useEffect, useState } from 'react';
import { useForm, type Path } from 'react-hook-form';
import { isApiError } from '@/lib/api';
import { useCreateCommunity } from '@/hooks/useCreateCommunity';
import { setSchemaFieldErrors, translateFieldErrors } from '@/lib/formErrors';
import {
  createCommunitySchema,
  parseWithFieldErrors,
  type CreateCommunityInput,
} from '@/lib/schemas';
import { Form, FormError, FormField, FormSubmit } from '@/components/ui/Form';
import { Button } from '@/components/ui/Button';
import { useTranslation } from '@/hooks/useLocale';
import styles from './CreateCommunityForm.module.css';

export interface CreateCommunityFormValues {
  name: string;
  description: string;
  issuerPublicKey: string;
  assetCode: string;
  assetIssuer: string;
}

export type CreateCommunityValues = CreateCommunityFormValues;

export interface CreateCommunityFormProps {
  onSubmit?: (values: CreateCommunityInput) => unknown | Promise<unknown>;
  onSuccess?: (community: unknown) => void;
  onCreated?: (community: unknown) => void;
  defaultValues?: Partial<CreateCommunityFormValues>;
  walletAddress?: string | null;
  issuerPublicKey?: string | null;
  onCancel?: () => void;
  submitLabel?: string;
  className?: string;
}

const EMPTY_VALUES: CreateCommunityFormValues = {
  name: '',
  description: '',
  issuerPublicKey: '',
  assetCode: '',
  assetIssuer: '',
};

const CREATE_FORM_FIELDS: readonly (keyof CreateCommunityFormValues)[] = [
  'name',
  'description',
  'issuerPublicKey',
  'assetCode',
  'assetIssuer',
];

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

export function CreateCommunityForm({
  onSubmit,
  onSuccess,
  onCreated,
  defaultValues,
  walletAddress,
  issuerPublicKey,
  onCancel,
  submitLabel,
  className,
}: CreateCommunityFormProps): React.JSX.Element {
  const { t, locale } = useTranslation();
  const label = submitLabel ?? t('community.createCommunity');
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const { submit: createCommunity } = useCreateCommunity();
  const hasIssuerOverride = walletAddress !== undefined || issuerPublicKey !== undefined;
  const walletIssuer = hasIssuerOverride ? (walletAddress ?? issuerPublicKey ?? '') : undefined;
  const issuerLocked = Boolean(walletIssuer);
  const form = useForm<CreateCommunityFormValues>({
    defaultValues: {
      ...EMPTY_VALUES,
      ...defaultValues,
      ...(walletIssuer ? { issuerPublicKey: walletIssuer } : {}),
    },
    mode: 'onTouched',
  });

  useEffect(() => {
    if (!hasIssuerOverride) return;
    form.setValue('issuerPublicKey', walletIssuer ?? '', {
      shouldDirty: true,
      shouldValidate: Boolean(walletIssuer),
    });
    form.clearErrors('issuerPublicKey');
  }, [form, hasIssuerOverride, walletIssuer]);

  const handleSubmit = async (values: CreateCommunityFormValues): Promise<void> => {
    setSuccessMessage(null);
    form.clearErrors();

    const parsed = parseWithFieldErrors(createCommunitySchema, values);
    if (!parsed.success) {
      const firstField = setSchemaFieldErrors(
        form.setError,
        translateFieldErrors(parsed.errors, locale),
        CREATE_FORM_FIELDS
      );
      if (firstField) form.setFocus(firstField as Path<CreateCommunityFormValues>);
      return;
    }

    if (walletAddress && parsed.data.issuerPublicKey !== walletAddress) {
      const firstField = setSchemaFieldErrors(
        form.setError,
        { issuerPublicKey: t('community.issuerMustMatchWallet') },
        CREATE_FORM_FIELDS
      );
      if (firstField) form.setFocus(firstField as Path<CreateCommunityFormValues>);
      return;
    }

    const { description, ...valuesWithoutDescription } = parsed.data;
    const input = description
      ? { ...valuesWithoutDescription, description }
      : valuesWithoutDescription;

    try {
      const result = onSubmit ? await onSubmit(input) : await createCommunity(input);

      onSuccess?.(result);
      onCreated?.(result);
      setSuccessMessage(t('community.communityCreated'));
    } catch (error) {
      if (isApiError(error) && error.details.length > 0) {
        const firstField = setSchemaFieldErrors(
          form.setError,
          Object.fromEntries(error.details.map(({ path, message }) => [path, message])),
          CREATE_FORM_FIELDS
        );
        if (firstField) form.setFocus(firstField as Path<CreateCommunityFormValues>);
        return;
      }
      throw new Error(errorMessage(error, t('community.unableToCreateCommunity')));
    }
  };

  return (
    <div className={[styles.wrapper, className].filter(Boolean).join(' ')}>
      <Form<CreateCommunityFormValues>
        form={form}
        onSubmit={handleSubmit}
        aria-label={t('community.createCommunity')}
        className={styles.form}
      >
        <FormField<CreateCommunityFormValues>
          name="name"
          label={t('community.communityName')}
          description={t('community.communityNameDescription')}
          required
        >
          {(field) => (
            <input
              {...field}
              type="text"
              autoComplete="organization"
              maxLength={64}
              placeholder={t('community.communityNamePlaceholder')}
            />
          )}
        </FormField>

        <FormField<CreateCommunityFormValues>
          name="description"
          label={t('community.communityDescription')}
          description={t('community.communityDescriptionDescription')}
        >
          {(field) => (
            <textarea
              {...field}
              rows={4}
              maxLength={500}
              placeholder={t('community.communityDescriptionPlaceholder')}
            />
          )}
        </FormField>

        <FormField<CreateCommunityFormValues>
          name="issuerPublicKey"
          label={t('community.issuerPublicKey')}
          description={t('community.issuerPublicKeyDescription')}
          required
        >
          {(field) => (
            <input
              {...field}
              type="text"
              inputMode="text"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              readOnly={issuerLocked}
              aria-readonly={issuerLocked || undefined}
              placeholder={t('community.stellarAddressPlaceholder')}
            />
          )}
        </FormField>

        <FormField<CreateCommunityFormValues>
          name="assetCode"
          label={t('community.assetCode')}
          description={t('community.assetCodeDescription')}
          required
        >
          {(field) => (
            <input
              {...field}
              type="text"
              autoCapitalize="characters"
              autoCorrect="off"
              maxLength={12}
              placeholder={t('community.assetCodePlaceholder')}
            />
          )}
        </FormField>

        <FormField<CreateCommunityFormValues>
          name="assetIssuer"
          label={t('community.assetIssuer')}
          description={t('community.assetIssuerDescription')}
          required
        >
          {(field) => (
            <input
              {...field}
              type="text"
              inputMode="text"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              placeholder={t('community.stellarAddressPlaceholder')}
            />
          )}
        </FormField>

        {successMessage && (
          <p className={styles.success} role="status">
            {successMessage}
          </p>
        )}
        <FormError />
        <div className={styles.actions}>
          <FormSubmit pendingLabel={t('community.creating')}>{label}</FormSubmit>
          {onCancel && (
            <Button type="button" variant="secondary" onClick={onCancel}>
              {t('common.cancel')}
            </Button>
          )}
        </div>
      </Form>
    </div>
  );
}

export default CreateCommunityForm;
