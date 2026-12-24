'use client';

import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useSWRConfig } from 'swr';
import { api, isApiError } from '@/lib/api';
import {
  parseSettings,
  toFormValues,
  type CommunitySettingsFormValues,
  type SettingsErrorKind,
} from '@/lib/communitySettings';
import { useOptionalTranslation } from '@/hooks/useLocale';
import { useOptionalAuth } from '@/hooks/useAuth';
import { useCommunity } from '@/hooks/useCommunities';
import { useCommunityMembers } from '@/hooks/useCommunityMembers';
import { Form, FormError, FormField, FormInput, FormSubmit } from '@/components/ui/Form';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { LoadingSkeleton } from '@/components/ui/LoadingSkeleton';
import styles from './CommunitySettingsForm.module.css';

export interface CommunitySettingsFormProps {
  communityId: string;
}

type Translate = ReturnType<typeof useOptionalTranslation>['t'];

function errorText(t: Translate, error: SettingsErrorKind): string {
  switch (error.kind) {
    case 'number':
      return t('communitySettings.errors.number');
    case 'whole':
      return t('communitySettings.errors.whole');
    case 'range':
      return t('communitySettings.errors.range', { min: error.min, max: error.max });
    case 'min':
      return t('communitySettings.errors.min', { min: error.min });
  }
}

interface FieldsProps {
  communityId: string;
  initialSettings: unknown;
}

function SettingsFields({ communityId, initialSettings }: FieldsProps): React.JSX.Element {
  const { t } = useOptionalTranslation();
  const { mutate } = useSWRConfig();
  const form = useForm<CommunitySettingsFormValues>({
    defaultValues: toFormValues(initialSettings),
    mode: 'onTouched',
  });
  const [saved, setSaved] = useState(false);

  const handleSubmit = async (values: CommunitySettingsFormValues): Promise<void> => {
    setSaved(false);
    form.clearErrors();

    const parsed = parseSettings(values);
    if (!parsed.success) {
      let first: keyof CommunitySettingsFormValues | null = null;
      for (const [key, error] of Object.entries(parsed.errors)) {
        const field = key as keyof CommunitySettingsFormValues;
        form.setError(field, { type: 'validate', message: errorText(t, error) });
        first ??= field;
      }
      if (first) form.setFocus(first);
      return;
    }

    try {
      await api.put<unknown>(`/api/v1/communities/${encodeURIComponent(communityId)}`, {
        settings: parsed.settings,
      });
    } catch (error) {
      // The server's message names the exact key or bound that failed.
      throw new Error(
        isApiError(error) && error.message ? error.message : t('communitySettings.saveError')
      );
    }

    await mutate(`/api/v1/communities/${communityId}`);
    form.reset(values);
    setSaved(true);
  };

  return (
    <Form<CommunitySettingsFormValues>
      form={form}
      onSubmit={handleSubmit}
      aria-label={t('communitySettings.title')}
      className={styles.form}
    >
      <p className={styles.hint}>{t('communitySettings.optionalHint')}</p>

      <FormField<CommunitySettingsFormValues>
        name="ltvLimit"
        label={t('communitySettings.ltvLimit')}
        description={t('communitySettings.ltvLimitHelp')}
      >
        {(field) => <FormInput field={field} type="number" inputMode="decimal" step="any" />}
      </FormField>

      <FormField<CommunitySettingsFormValues>
        name="inviteMode"
        label={t('communitySettings.inviteMode')}
        description={t('communitySettings.inviteModeHelp')}
      >
        {(field) => (
          <select {...field} className={styles.select}>
            <option value="">{t('communitySettings.inviteModeDefault')}</option>
            <option value="open">{t('communitySettings.inviteModeOpen')}</option>
            <option value="request">{t('communitySettings.inviteModeRequest')}</option>
          </select>
        )}
      </FormField>

      <FormField<CommunitySettingsFormValues>
        name="threshold"
        label={t('communitySettings.threshold')}
        description={t('communitySettings.thresholdHelp')}
      >
        {(field) => <FormInput field={field} type="number" inputMode="numeric" step="1" />}
      </FormField>

      <FormField<CommunitySettingsFormValues>
        name="loanLimit"
        label={t('communitySettings.loanLimit')}
        description={t('communitySettings.loanLimitHelp')}
      >
        {(field) => <FormInput field={field} type="number" inputMode="decimal" step="any" />}
      </FormField>

      <FormField<CommunitySettingsFormValues>
        name="quorum"
        label={t('communitySettings.quorum')}
        description={t('communitySettings.quorumHelp')}
      >
        {(field) => <FormInput field={field} type="number" inputMode="decimal" step="any" />}
      </FormField>

      <FormField<CommunitySettingsFormValues>
        name="votingPeriodDays"
        label={t('communitySettings.votingPeriodDays')}
        description={t('communitySettings.votingPeriodDaysHelp')}
      >
        {(field) => <FormInput field={field} type="number" inputMode="numeric" step="1" />}
      </FormField>

      {saved && <Alert variant="success">{t('communitySettings.saved')}</Alert>}
      <FormError />
      <div className={styles.actions}>
        <FormSubmit pendingLabel={t('communitySettings.saving')}>
          {t('communitySettings.save')}
        </FormSubmit>
      </div>
    </Form>
  );
}

/**
 * Settings editor for a community. It is only rendered for a signed-in admin
 * of that community; everyone else sees an explanation instead of the form.
 * The API enforces the same rule, so hiding the form is a courtesy, not the
 * security boundary.
 */
export function CommunitySettingsForm({
  communityId,
}: CommunitySettingsFormProps): React.JSX.Element {
  const { t } = useOptionalTranslation();
  const auth = useOptionalAuth();
  const community = useCommunity(communityId);
  const members = useCommunityMembers(communityId);

  if (community.isLoading || members.isLoading) {
    return <LoadingSkeleton variant="text" count={5} label={t('communitySettings.loading')} />;
  }

  const loadError = community.error ?? members.error;
  if (loadError || !community.data) {
    return (
      <Alert variant="error" title={t('communitySettings.loadError')}>
        <p>{loadError instanceof Error ? loadError.message : ''}</p>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => {
            void community.mutate();
            void members.mutate();
          }}
        >
          {t('common.retry')}
        </Button>
      </Alert>
    );
  }

  if (!auth?.isAuthenticated || !auth.address) {
    return <Alert variant="info">{t('communitySettings.connectWallet')}</Alert>;
  }

  const isAdmin = Boolean(
    members.data?.some((m) => m.stellar_address === auth.address && m.role === 'admin')
  );
  if (!isAdmin) {
    return (
      <Alert variant="warning" title={t('communitySettings.adminOnlyTitle')}>
        {t('communitySettings.adminOnly')}
      </Alert>
    );
  }

  return (
    <SettingsFields
      communityId={communityId}
      initialSettings={(community.data as { settings?: unknown }).settings}
    />
  );
}

export default CommunitySettingsForm;
