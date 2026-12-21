'use client';

import { useState, type FormEvent } from 'react';
import { Select, type SelectOption } from '@/components/ui/Select';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { setSchemaFieldErrors, translateFieldErrors } from '@/lib/formErrors';
import { addMemberSchema, toFieldErrors, type MemberRole } from '@/lib/schemas';
import { useTranslation } from '@/hooks/useLocale';
import styles from './AddMemberForm.module.css';

const ROLE_LABELS: Record<MemberRole, string> = {
  member: 'community.roleMember',
  admin: 'community.roleAdmin',
  treasurer: 'community.roleTreasurer',
  observer: 'community.roleObserver',
};

export const MEMBER_ROLE_OPTIONS: SelectOption[] = [
  { value: 'member', label: 'Member' },
  { value: 'admin', label: 'Admin' },
  { value: 'treasurer', label: 'Treasurer' },
  { value: 'observer', label: 'Observer' },
];

export interface AddMemberValues {
  stellarAddress: string;
  role: MemberRole;
}

export interface AddMemberFormProps {
  onSubmit: (values: AddMemberValues) => Promise<void> | void;
  isLoading?: boolean;
  existingAddresses?: string[];
  className?: string;
}

export function AddMemberForm({
  onSubmit,
  isLoading = false,
  existingAddresses = [],
  className,
}: AddMemberFormProps) {
  const { t, locale } = useTranslation();
  const [stellarAddress, setStellarAddress] = useState('');
  const [role, setRole] = useState<string>('member');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [addedAddress, setAddedAddress] = useState<string | null>(null);

  const trimmedAddress = stellarAddress.trim();
  const isDuplicate =
    existingAddresses.length > 0 && existingAddresses.some((entry) => entry === trimmedAddress);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitError(null);
    setAddedAddress(null);

    const parsed = addMemberSchema.safeParse({
      stellarAddress: trimmedAddress,
      role: role || undefined,
    });

    if (!parsed.success) {
      setErrors(translateFieldErrors(toFieldErrors(parsed.error), locale));
      return;
    }

    setErrors({});

    try {
      await onSubmit({ ...parsed.data, role: parsed.data.role ?? 'member' });
      setStellarAddress('');
      setAddedAddress(trimmedAddress);
    } catch (error) {
      setSubmitError(
        error instanceof Error && error.message ? error.message : t('community.addMemberError')
      );
    }
  };

  const roleOptions: SelectOption[] = MEMBER_ROLE_OPTIONS.map((option) => ({
    value: option.value,
    label: t(ROLE_LABELS[option.value as MemberRole]),
  }));

  return (
    <Card className={[styles.card, className].filter(Boolean).join(' ')}>
      <div className={styles.header}>
        <h2 className={styles.title}>{t('community.addMember')}</h2>
        <p className={styles.subtitle}>{t('community.addMemberSubtitle')}</p>
      </div>

      {submitError && <Alert variant="error">{submitError}</Alert>}

      {addedAddress && (
        <Alert variant="success" title={t('community.memberAdded')}>
          {t('community.memberJoinedCommunity', { address: addedAddress })}
        </Alert>
      )}

      <form onSubmit={(event) => void handleSubmit(event)} className={styles.form} noValidate>
        <Input
          label={t('community.stellarAddress')}
          required
          value={stellarAddress}
          onChange={(event) => setStellarAddress(event.target.value)}
          placeholder={t('community.stellarAddressPlaceholder')}
          helperText={t('community.stellarAddressHelper')}
          error={errors.stellarAddress}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          disabled={isLoading}
        />

        {isDuplicate && (
          <p className={styles.duplicate} role="status">
            {t('community.duplicateMember')}
          </p>
        )}

        <Select
          label={t('community.role')}
          options={roleOptions}
          value={role}
          onChange={setRole}
          helperText={t('community.roleHelper')}
          error={errors.role}
          disabled={isLoading}
        />

        <div className={styles.actions}>
          <Button
            type="submit"
            variant="primary"
            size="lg"
            isLoading={isLoading}
            loadingLabel={t('community.addingMember')}
          >
            {t('community.addMemberButton')}
          </Button>
        </div>
      </form>
    </Card>
  );
}
