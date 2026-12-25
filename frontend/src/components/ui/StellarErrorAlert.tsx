'use client';

import Link from 'next/link';
import { useTranslation } from '@/hooks/useLocale';
import { resolveStellarError } from '@/lib/stellarErrors';
import { Alert } from './Alert';
import styles from './StellarErrorAlert.module.css';

export interface StellarErrorAlertProps {
  error: unknown;
  isLoading?: boolean;
  communityId?: string;
  onRetry?: () => void;
  title?: string;
}

/**
 * Renders a localized Stellar/API error message along with an optional
 * corrective action (trustline link, top-up link, or retry button).
 */
export function StellarErrorAlert({
  error,
  isLoading = false,
  communityId,
  onRetry,
  title,
}: StellarErrorAlertProps) {
  const { t } = useTranslation();

  if (isLoading) {
    return (
      <div className={styles.loading} role="status" aria-live="polite">
        {t('common.loading')}
      </div>
    );
  }

  if (!error) {
    return null;
  }

  const resolved = resolveStellarError(error, t, { communityId });
  const action = resolved.action;
  const showRetryButton = action?.kind === 'retry' && Boolean(onRetry);
  const showLinkAction = action?.kind === 'link' && Boolean(action.href);

  return (
    <Alert variant="error" title={title} className={styles.container}>
      <p>{resolved.message}</p>
      {(showLinkAction || showRetryButton) && (
        <div className={styles.actionRow}>
          {showLinkAction && action?.href && (
            <Link href={action.href} className={styles.actionLink}>
              {action.label}
            </Link>
          )}
          {showRetryButton && action && (
            <button type="button" onClick={onRetry} className={styles.actionButton}>
              {action.label}
            </button>
          )}
        </div>
      )}
    </Alert>
  );
}
