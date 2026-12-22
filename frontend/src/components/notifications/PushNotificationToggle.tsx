'use client';

import { usePushNotifications } from '@/hooks/usePushNotifications';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import styles from './PushNotificationToggle.module.css';

/**
 * Lets a member turn transaction-confirmation notifications on or off for this
 * browser. Renders nothing where the browser has no push support, so it never
 * offers a control that cannot work.
 */
export function PushNotificationToggle() {
  const { supported, permission, enabled, busy, error, enable, disable } = usePushNotifications();

  if (!supported) return null;

  const blocked = permission === 'denied';

  return (
    <Card className={styles.card}>
      <h2 className={styles.title} id="push-notifications-heading">
        Notifications
      </h2>
      <p className={styles.description} id="push-notifications-description">
        Get a browser notification when one of your transactions is confirmed on Stellar.
      </p>

      <p role="status" className={styles.status}>
        {enabled ? 'Transaction notifications are on.' : 'Transaction notifications are off.'}
      </p>

      {blocked && !enabled && (
        <Alert variant="warning">
          Notifications are blocked for this site. Allow them in your browser settings, then try
          again.
        </Alert>
      )}
      {error && !blocked && <Alert variant="error">{error}</Alert>}

      <div>
        {enabled ? (
          <Button
            variant="secondary"
            onClick={() => void disable()}
            isLoading={busy}
            loadingLabel="Turning off notifications"
            aria-describedby="push-notifications-description"
          >
            Turn off notifications
          </Button>
        ) : (
          <Button
            onClick={() => void enable()}
            isLoading={busy}
            loadingLabel="Turning on notifications"
            disabled={blocked}
            aria-describedby="push-notifications-description"
          >
            Turn on notifications
          </Button>
        )}
      </div>
    </Card>
  );
}
