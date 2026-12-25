'use client';

import Link from 'next/link';
import { CommunitySettingsForm } from '@/components/community/CommunitySettingsForm';
import { WalletConnect } from '@/components/wallet/WalletConnect';
import { useOptionalTranslation } from '@/hooks/useLocale';
import styles from '../edit/page.module.css';

interface CommunitySettingsPageClientProps {
  communityId: string;
}

/** Client boundary for the settings route; the form decides who may see it. */
export function CommunitySettingsPageClient({
  communityId,
}: CommunitySettingsPageClientProps): React.JSX.Element {
  const { t } = useOptionalTranslation();

  return (
    <main className={styles.page}>
      <div className={styles.container}>
        <div className={styles.topbar}>
          <div>
            <Link
              href={`/communities/${encodeURIComponent(communityId)}`}
              className={styles.backLink}
            >
              ← {t('communitySettings.backToCommunity')}
            </Link>
            <h1 className={styles.title}>{t('communitySettings.title')}</h1>
            <p className={styles.subtitle}>{t('communitySettings.subtitle')}</p>
          </div>
          <WalletConnect />
        </div>

        <CommunitySettingsForm communityId={communityId} />
      </div>
    </main>
  );
}

export default CommunitySettingsPageClient;
