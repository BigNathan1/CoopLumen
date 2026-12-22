import type { Metadata } from 'next';
import { InviteAcceptCard } from '@/components/community/InviteAcceptCard';

export const metadata: Metadata = {
  title: 'Join Community | CoopLumen',
  description: 'Redeem a shareable invite link to join a community.',
};

interface JoinCommunityPageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ token?: string }>;
}

export default async function JoinCommunityPage({ params, searchParams }: JoinCommunityPageProps) {
  const { id } = await params;
  const { token = '' } = await searchParams;
  return <InviteAcceptCard communityId={id} token={token} />;
}
