import type { Metadata } from 'next';
import { AnalyticsDashboard } from '@/components/analytics/AnalyticsDashboard';

export const metadata: Metadata = {
  title: 'Analytics | CoopLumen',
  description: "A community's loan analytics and token velocity.",
};

interface CommunityAnalyticsPageProps {
  params: Promise<{ id: string }>;
}

/** App Router entry point for one community's analytics dashboard. */
export default async function CommunityAnalyticsPage({ params }: CommunityAnalyticsPageProps) {
  const { id } = await params;
  return <AnalyticsDashboard communityId={id} />;
}
