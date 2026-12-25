'use client';

import { useEffect, useMemo, useState } from 'react';
import { useForm, type Path } from 'react-hook-form';
import { api, isApiError } from '@/lib/api';
import { setSchemaFieldErrors, translateFieldErrors } from '@/lib/formErrors';
import {
  updateCommunitySchema,
  parseWithFieldErrors,
  type UpdateCommunityInput,
} from '@/lib/schemas';
import { Form, FormError, FormField, FormSubmit } from '@/components/ui/Form';
import { Button } from '@/components/ui/Button';
import { Alert } from '@/components/ui/Alert';
import { useTranslation } from '@/hooks/useLocale';
import styles from './EditCommunityForm.module.css';

export interface EditableCommunity {
  id?: string;
  name: string;
  description?: string | null;
  asset_code?: string;
  asset_issuer?: string;
  issuer_public_key?: string;
  [key: string]: unknown;
}

export interface EditCommunityFormValues {
  name: string;
  description: string;
}

export type EditCommunityValues = EditCommunityFormValues;

export interface EditCommunityFormProps {
  community?: EditableCommunity;
  initialCommunity?: EditableCommunity;
  communityId?: string;
  defaultValues?: Partial<EditCommunityFormValues>;
  onSubmit?: (values: UpdateCommunityInput) => unknown | Promise<unknown>;
  onSave?: (values: UpdateCommunityInput) => unknown | Promise<unknown>;
  onSuccess?: (community: unknown) => void;
  onUpdated?: (community: unknown) => void;
  onCancel?: () => void;
  submitLabel?: string;
  className?: string;
}

const EDIT_FORM_FIELDS: readonly (keyof EditCommunityFormValues)[] = ['name', 'description'];

function valuesFromCommunity(community?: EditableCommunity): EditCommunityFormValues {
  return {
    name: community?.name ?? '',
    description: community?.description ?? '',
  };
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

function valuesFromResult(
  result: unknown,
  fallback: EditCommunityFormValues
): EditCommunityFormValues {
  if (typeof result !== 'object' || result === null) return fallback;
  const response = result as Record<string, unknown>;
  const name = typeof response.name === 'string' ? response.name : fallback.name;
  const description =
    typeof response.description === 'string'
      ? response.description
      : response.description === null
        ? ''
        : fallback.description;
  return { name, description };
}

export function EditCommunityForm({
  community,
  initialCommunity,
  communityId,
  defaultValues,
  onSubmit,
  onSave,
  onSuccess,
  onUpdated,
  onCancel,
  submitLabel,
  className,
}: EditCommunityFormProps): React.JSX.Element {
  const { t, locale } = useTranslation();
  const label = submitLabel ?? t('community.saveChanges');
  const record = community ?? initialCommunity;
  const defaultName = defaultValues?.name;
  const defaultDescription = defaultValues?.description;
  const initialValues = useMemo(() => {
    const communityValues = valuesFromCommunity(record);
    return {
      name: defaultName ?? communityValues.name,
      description: defaultDescription ?? communityValues.description,
    };
  }, [defaultDescription, defaultName, record]);
  const form = useForm<EditCommunityFormValues>({
    defaultValues: initialValues,
    mode: 'onTouched',
  });
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  useEffect(() => {
    if (record) {
      form.reset(initialValues);
      setSuccessMessage(null);
    }
  }, [form, initialValues, record]);

  const handleSubmit = async (values: EditCommunityFormValues): Promise<void> => {
    setSuccessMessage(null);
    form.clearErrors();

    const parsed = parseWithFieldErrors(updateCommunitySchema, {
      name: values.name,
      description: values.description.trim() || null,
    });
    if (!parsed.success) {
      const firstField = setSchemaFieldErrors(
        form.setError,
        translateFieldErrors(parsed.errors, locale),
        EDIT_FORM_FIELDS
      );
      if (firstField) form.setFocus(firstField as Path<EditCommunityFormValues>);
      return;
    }

    try {
      const submit = onSubmit ?? onSave;
      const targetId = communityId ?? record?.id;
      if (!submit && !targetId) {
        throw new Error('A community ID is required before saving changes.');
      }

      const result = submit
        ? await submit(parsed.data)
        : await api.put<unknown>(
            `/api/v1/communities/${encodeURIComponent(targetId ?? '')}`,
            parsed.data
          );

      onSuccess?.(result);
      onUpdated?.(result);
      form.reset(
        valuesFromResult(result, {
          name: parsed.data.name ?? values.name,
          description: typeof parsed.data.description === 'string' ? parsed.data.description : '',
        })
      );
      setSuccessMessage(t('community.communityChangesSaved'));
    } catch (error) {
      if (isApiError(error) && error.details.length > 0) {
        const firstField = setSchemaFieldErrors(
          form.setError,
          Object.fromEntries(error.details.map(({ path, message }) => [path, message])),
          EDIT_FORM_FIELDS
        );
        if (firstField) form.setFocus(firstField as Path<EditCommunityFormValues>);
        return;
      }
      throw new Error(errorMessage(error, t('community.unableToSaveCommunityChanges')));
    }
  };

  if (!record) {
    return (
      <Alert variant="error" title={t('community.communityUnavailable')}>
        {t('community.communityNotLoaded')}
      </Alert>
    );
  }

  const assetCode =
    record.asset_code ?? (typeof record.assetCode === 'string' ? record.assetCode : undefined);
  const assetIssuer =
    record.asset_issuer ??
    (typeof record.assetIssuer === 'string' ? record.assetIssuer : undefined) ??
    record.issuer_public_key ??
    (typeof record.issuerPublicKey === 'string' ? record.issuerPublicKey : undefined);

  return (
    <div className={[styles.wrapper, className].filter(Boolean).join(' ')}>
      <Form<EditCommunityFormValues>
        form={form}
        onSubmit={handleSubmit}
        aria-label={t('community.editCommunity')}
        className={styles.form}
      >
        <FormField<EditCommunityFormValues>
          name="name"
          label={t('community.communityName')}
          description={t('community.communityNameDescription')}
          required
        >
          {(field) => <input {...field} type="text" autoComplete="organization" maxLength={64} />}
        </FormField>

        <FormField<EditCommunityFormValues>
          name="description"
          label={t('community.communityDescription')}
          description={t('community.communityDescriptionDescription')}
        >
          {(field) => <textarea {...field} rows={5} maxLength={500} />}
        </FormField>

        <dl className={styles.identity} aria-label="Community asset identity">
          <div>
            <dt>{t('community.assetCode')}</dt>
            <dd>{assetCode ?? '—'}</dd>
          </div>
          <div>
            <dt>{t('community.assetIssuer')}</dt>
            <dd className={styles.address}>{assetIssuer ?? '—'}</dd>
          </div>
        </dl>

        {successMessage && (
          <p className={styles.success} role="status">
            {successMessage}
          </p>
        )}
        <FormError />
        <div className={styles.actions}>
          <FormSubmit pendingLabel={t('community.saving')}>{label}</FormSubmit>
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

export default EditCommunityForm;
