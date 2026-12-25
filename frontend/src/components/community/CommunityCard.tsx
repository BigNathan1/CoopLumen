'use client';

import Link from 'next/link';
import { KycStatusBadge } from '@/components/profile/KycStatusBadge';
import type { Community } from '@/hooks/useCommunities';
import { useKycStatus } from '@/hooks/useKycStatus';
import { useTranslation } from '@/hooks/useLocale';
import styles from './CommunityCard.module.css';
import { sanitizeUserText } from '@/lib/sanitize';

export type DiscoverableCommunity = Community & {
  member_count?: number;
  token_count?: number;
  is_joined?: boolean;
};

interface Props {
  community: DiscoverableCommunity;
  onJoin?: (id: string) => void;
}

export function CommunityCard({ community, onJoin }: Props): React.JSX.Element {
  const { t } = useTranslation();
  const createdDate = new Date(community.created_at).toLocaleDateString();
  const { data: kycData } = useKycStatus(community.issuer_public_key);

  const communityId = community.id || community.issuer_public_key;

  const handleJoinClick = (e: React.MouseEvent<HTMLButtonElement>): void => {
    e.preventDefault();
    e.stopPropagation();
    if (onJoin) onJoin(communityId);
  };

  const isJoined = Boolean(community.is_joined);

  return (
    <article className={styles.card}>
      <Link
        href={`/communities/${communityId}`}
        className={styles.linkOverlay}
        aria-label={t('community.viewDetails', { name: community.name })}
      />

      <div className={styles.content}>
        <div className={styles.header}>
          <h3 className={styles.name}>{sanitizeUserText(community.name)}</h3>
          <span className={styles.token}>{community.asset_code}</span>
          {kycData && <KycStatusBadge status={kycData.status} />}
        </div>

        {community.description && (
          <p className={styles.description}>{sanitizeUserText(community.description)}</p>
        )}

        <div className={styles.meta}>
          <span>
            {t('community.issuer')}: {community.issuer_public_key.slice(0, 8)}…
          </span>
          <span>
            {t('community.created')} {createdDate}
          </span>
        </div>

        <div className={styles.metrics}>
          <div className={styles.metric}>
            <span className={styles.metricValue}>{community.member_count ?? 0}</span>
            <span className={styles.metricLabel}> {t('community.members')}</span>
          </div>
          <div className={styles.metric}>
            <span className={styles.metricValue}>{community.token_count ?? 0}</span>
            <span className={styles.metricLabel}> {t('community.tokens')}</span>
          </div>
        </div>
      </div>

      <div className={styles.actions}>
        <button
          onClick={handleJoinClick}
          disabled={isJoined}
          className={isJoined ? styles.buttonJoined : styles.buttonJoin}
          aria-label={
            isJoined
              ? t('community.joinedCommunity', { name: community.name })
              : t('community.joinCommunity', { name: community.name })
          }
        >
          {isJoined ? t('community.joined') : t('community.joinButton')}
        </button>
      </div>
    </article>
  );
}
