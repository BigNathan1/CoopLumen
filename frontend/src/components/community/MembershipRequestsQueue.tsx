'use client';

import { useState } from 'react';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { LoadingSkeleton } from '@/components/ui/LoadingSkeleton';
import { useOptionalTranslation } from '@/hooks/useLocale';
import { useMembershipRequestsQueue } from '@/hooks/useMembershipRequests';
import styles from './MembershipRequestsQueue.module.css';

export interface MembershipRequestsQueueProps {
  communityId: string;
  onApproved?: () => void;
}

/** Admin approval queue for pending community membership requests. */
export function MembershipRequestsQueue({ communityId, onApproved }: MembershipRequestsQueueProps) {
  const { t } = useOptionalTranslation();
  const { requests, isLoading, error, activeId, approve, decline } =
    useMembershipRequestsQueue(communityId);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);

  const handleApprove = async (requestId: string) => {
    setFeedback(null);
    setValidationError(null);
    const ok = await approve(requestId);
    if (ok) {
      setFeedback(t('membership.approvedFeedback'));
      onApproved?.();
    }
  };

  const handleDecline = async (requestId: string) => {
    setFeedback(null);
    const reason = (reasons[requestId] ?? '').trim();
    if (!reason) {
      setValidationError(t('membership.declineReasonRequired'));
      return;
    }
    setValidationError(null);
    const ok = await decline(requestId, reason);
    if (ok) {
      setFeedback(t('membership.declinedFeedback'));
    }
  };

  return (
    <section aria-label={t('membership.queueTitle')} className={styles.section}>
      <h2 className={styles.heading}>{t('membership.queueTitle')}</h2>

      {feedback && <Alert variant="success">{feedback}</Alert>}
      {validationError && <Alert variant="error">{validationError}</Alert>}
      {error && (
        <Alert variant="error" title={t('membership.queueError')}>
          {error}
        </Alert>
      )}

      {isLoading ? (
        <LoadingSkeleton
          variant="rect"
          height={56}
          count={2}
          gap={8}
          label={t('membership.queueLoading')}
        />
      ) : requests.length === 0 ? (
        <EmptyState title={t('membership.queueEmpty')} message="" />
      ) : (
        <ul className={styles.list}>
          {requests.map((req) => {
            const busy = activeId === req.id;
            return (
              <li key={req.id} className={styles.item}>
                <span className={styles.address}>{req.stellar_address}</span>
                {req.message && <p className={styles.message}>{req.message}</p>}
                <div className={styles.declineBox}>
                  <input
                    type="text"
                    value={reasons[req.id] ?? ''}
                    onChange={(e) => setReasons((prev) => ({ ...prev, [req.id]: e.target.value }))}
                    placeholder={t('membership.declineReasonPlaceholder')}
                    aria-label={`${t('membership.declineReasonLabel')} (${req.stellar_address})`}
                    className={styles.input}
                  />
                  <div className={styles.actions}>
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => void handleApprove(req.id)}
                      isLoading={busy}
                      loadingLabel={t('membership.approving')}
                    >
                      {t('membership.approve')}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => void handleDecline(req.id)}
                      disabled={busy}
                    >
                      {t('membership.decline')}
                    </Button>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
