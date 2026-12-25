'use client';

import { useCommunityTokens } from '@/hooks/useTokens';
import { TokenAirdropForm } from './TokenAirdropForm';
import { TokenCard } from './TokenCard';
import { EmptyState } from '@/components/ui/EmptyState';
import { useTranslation } from '@/hooks/useLocale';
import styles from './TokenManagement.module.css';

interface Props {
  communityId: string;
}

export function TokenManagement({ communityId }: Props) {
  const { t } = useTranslation();
  const { data: tokens, error, isLoading } = useCommunityTokens(communityId);

  if (isLoading) {
    return (
      <div className={styles.state} role="status" aria-live="polite">
        {t('tokens.loadingTokens')}
      </div>
    );
  }

  if (error) {
    return (
      <div className={`${styles.state} ${styles.error}`} role="alert">
        {t('tokens.couldNotLoadTokens')}
      </div>
    );
  }

  if (!tokens?.length) {
    return (
      <EmptyState
        title={t('tokens.noTokensYet')}
        message={t('tokens.noTokensMessage')}
      />
    );
  }

  return (
    <>
      <div className={styles.grid}>
        {tokens.map((token) => (
          <TokenCard key={token.id} token={token} />
        ))}
      </div>
      <TokenAirdropForm communityId={communityId} token={tokens[0]} />
    </>
  );
}
