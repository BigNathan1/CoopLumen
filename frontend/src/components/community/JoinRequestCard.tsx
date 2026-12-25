'use client';

import { useId, useState } from 'react';
import { Alert } from '@/components/ui/Alert';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { useOptionalTranslation } from '@/hooks/useLocale';
import { useSubmitMembershipRequest } from '@/hooks/useMembershipRequests';
import styles from './JoinRequestCard.module.css';

export interface JoinRequestCardProps {
  communityId: string;
}

/** Allows an authenticated non-member to send a join request with an optional message. */
export function JoinRequestCard({ communityId }: JoinRequestCardProps) {
  const { t } = useOptionalTranslation();
  const { request, isSubmitting, error, submitRequest } = useSubmitMembershipRequest(communityId);
  const [message, setMessage] = useState('');
  const messageId = useId();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const created = await submitRequest(message);
    if (created) {
      setMessage('');
    }
  };

  if (request) {
    const statusKey =
      request.status === 'approved'
        ? 'membership.statusApproved'
        : request.status === 'declined'
          ? 'membership.statusDeclined'
          : 'membership.statusPending';
    const variant =
      request.status === 'approved'
        ? 'success'
        : request.status === 'declined'
          ? 'error'
          : 'warning';

    return (
      <div className={styles.card}>
        <h2 className={styles.heading}>{t('membership.requestTitle')}</h2>
        <div>
          <Badge variant={variant}>{request.status}</Badge>
        </div>
        <Alert variant={variant === 'error' ? 'error' : variant === 'success' ? 'success' : 'info'}>
          {t(statusKey)}
        </Alert>
      </div>
    );
  }

  return (
    <div className={styles.card}>
      <h2 className={styles.heading}>{t('membership.requestTitle')}</h2>
      <form onSubmit={(e) => void handleSubmit(e)} className={styles.form}>
        <label htmlFor={messageId} className={styles.label}>
          {t('membership.messageLabel')}
        </label>
        <textarea
          id={messageId}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder={t('membership.messagePlaceholder')}
          maxLength={500}
          className={styles.textarea}
        />

        {error && (
          <Alert variant="error" title={t('membership.requestError')}>
            {error}
          </Alert>
        )}

        <Button
          type="submit"
          variant="primary"
          isLoading={isSubmitting}
          loadingLabel={t('membership.submitting')}
        >
          {t('membership.requestButton')}
        </Button>
      </form>
    </div>
  );
}
