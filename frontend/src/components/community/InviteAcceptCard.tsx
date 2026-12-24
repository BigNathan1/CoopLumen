'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Alert } from '@/components/ui/Alert';
import { LoadingSkeleton } from '@/components/ui/LoadingSkeleton';
import { requestRaw } from '@/lib/api';
import styles from './InviteAcceptCard.module.css';

export interface InviteAcceptCardProps {
  communityId: string;
  token: string;
}

type RedeemResponse =
  | { mode: 'join'; member: { stellar_address: string; role: string } }
  | { mode: 'request'; request: { id: string; status: string } };

/** Redeems a shareable community invite token for the signed-in user. */
export function InviteAcceptCard({ communityId, token }: InviteAcceptCardProps) {
  const [status, setStatus] = useState<'loading' | 'joined' | 'requested' | 'error'>('loading');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    async function redeem() {
      if (!token.trim()) {
        setStatus('error');
        setError('This invite link is missing its token.');
        return;
      }

      setStatus('loading');
      setError(null);
      try {
        const res = await requestRaw<RedeemResponse>(
          'POST',
          `/api/v1/communities/${encodeURIComponent(communityId)}/invites/redeem`,
          { auth: true, body: { token } }
        );
        if (!active) return;
        setStatus(res.data.mode === 'request' ? 'requested' : 'joined');
      } catch (err) {
        if (!active) return;
        setStatus('error');
        setError(err instanceof Error ? err.message : 'Could not redeem invite link.');
      }
    }

    void redeem();
    return () => {
      active = false;
    };
  }, [communityId, token]);

  return (
    <div className={styles.card}>
      <h1 className={styles.heading}>Community invite</h1>

      {status === 'loading' && (
        <LoadingSkeleton
          variant="rect"
          height={40}
          count={2}
          gap={8}
          label="Checking invite link…"
        />
      )}

      {status === 'joined' && (
        <Alert variant="success" title="Welcome to the community">
          You have joined this community using the invite link.
        </Alert>
      )}

      {status === 'requested' && (
        <Alert variant="info" title="Join request submitted">
          Your request to join has been submitted for admin review.
        </Alert>
      )}

      {status === 'error' && (
        <Alert variant="error" title="Could not use invite link">
          {error ?? 'This invite link is no longer valid.'}
        </Alert>
      )}

      <Link href={`/communities/${communityId}`} className={styles.link}>
        View community
      </Link>
    </div>
  );
}
