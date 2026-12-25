'use client';

import { useDeletedCommunities, useRestoreCommunity } from '@/hooks/useDeletedCommunities';
import { useOptionalAuth } from '@/hooks/useAuth';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { LoadingSkeleton } from '@/components/ui/LoadingSkeleton';
import styles from './RecentlyDeletedCommunities.module.css';

function formatDate(value: string | undefined): string {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString();
}

/**
 * "Recently deleted" list for community admins: soft-deleted communities that
 * are still inside the restore grace period, each with a Restore button.
 */
export function RecentlyDeletedCommunities() {
  const auth = useOptionalAuth();
  const signedIn = Boolean(auth?.isAuthenticated);
  const { data, error, isLoading } = useDeletedCommunities(signedIn);
  const { restore, restoringId, error: restoreError } = useRestoreCommunity();

  if (!signedIn) {
    return (
      <Alert variant="info" title="Sign in required">
        Connect your wallet to see communities you administer that were recently deleted.
      </Alert>
    );
  }

  if (isLoading) {
    return (
      <LoadingSkeleton variant="text" width="60%" label="Loading recently deleted communities" />
    );
  }

  if (error) {
    return (
      <Alert variant="error" title="Could not load recently deleted communities">
        {error instanceof Error ? error.message : 'Please try again.'}
      </Alert>
    );
  }

  return (
    <section className={styles.section} aria-label="Recently deleted communities">
      {restoreError && (
        <Alert variant="error" title="Could not restore community">
          {restoreError}
        </Alert>
      )}

      {!data || data.length === 0 ? (
        <EmptyState
          title="Nothing to restore"
          message="Communities you delete can be restored here for a limited time."
        />
      ) : (
        <ul className={styles.list}>
          {data.map((community) => {
            const id = community.id ?? '';
            const name = community.name ?? 'Unnamed community';
            return (
              <li key={id} className={styles.row}>
                <div className={styles.info}>
                  <span className={styles.name}>{name}</span>
                  <span className={styles.meta}>
                    Deleted {formatDate(community.deleted_at)}
                    {community.deleted_by && (
                      <>
                        {' by '}
                        <code title={community.deleted_by}>
                          {community.deleted_by.slice(0, 4)}…{community.deleted_by.slice(-4)}
                        </code>
                      </>
                    )}
                    {' · '}Restorable until {formatDate(community.restorable_until)}
                  </span>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  aria-label={`Restore ${name}`}
                  isLoading={restoringId === id}
                  loadingLabel="Restoring"
                  disabled={restoringId !== null}
                  onClick={() => restore(id)}
                >
                  Restore
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export default RecentlyDeletedCommunities;
