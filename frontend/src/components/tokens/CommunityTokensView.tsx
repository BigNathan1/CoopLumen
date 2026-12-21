'use client';

import Link from 'next/link';
import { useCommunity } from '@/hooks/useCommunities';
import { TokenManagement } from './TokenManagement';
import { useTranslation } from '@/hooks/useLocale';
import styles from './CommunityTokensView.module.css';

interface Props {
  communityId: string;
}

export function CommunityTokensView({ communityId }: Props) {
  const { t } = useTranslation();
  const { data: community, error, isLoading } = useCommunity(communityId);

  return (
    <div className={styles.layout}>
      <Link href={`/communities/${communityId}`} className={styles.back}>
        ← Back to community
      </Link>

      <div className={styles.header}>
        <h1 className={styles.title}>
          {isLoading ? 'Loading…' : community?.name ?? 'Tokens'}
        </h1>
        <p className={styles.subtitle}>{t('tokens.tokensIssuedForCommunity')}</p>
      </div>

      {error && (
        <div className={styles.communityError} role="alert">
          {t('tokens.couldNotLoadCommunity')}
        </div>
      )}

      <TokenManagement communityId={communityId} />
    </div>
  );
}
