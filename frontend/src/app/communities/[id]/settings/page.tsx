import type { Metadata } from 'next';
import { CommunitySettingsPageClient } from './CommunitySettingsPageClient';

export const metadata: Metadata = {
  title: 'Community Settings | CoopLumen',
  description: 'Configure lending limits, invitations and approval thresholds for a community.',
};

interface CommunitySettingsPageProps {
  params: Promise<{ id: string }>;
}

/** App Router entry point for a community's settings page. */
export default async function CommunitySettingsPage({ params }: CommunitySettingsPageProps) {
  const { id } = await params;
  return <CommunitySettingsPageClient communityId={id} />;
}
