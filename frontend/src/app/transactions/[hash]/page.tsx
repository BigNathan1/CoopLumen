import type { Metadata } from 'next';
import { TransactionDetail } from '@/components/transactions/TransactionDetail';

export const metadata: Metadata = {
  title: 'Transaction Details | CoopLumen',
  description: 'Decoded Stellar transaction details and related community activity.',
};

interface TransactionDetailPageProps {
  params: Promise<{ hash: string }>;
}

/** App Router entry point for a single transaction detail view. */
export default async function TransactionDetailPage({ params }: TransactionDetailPageProps) {
  const { hash } = await params;
  return <TransactionDetail hash={hash} />;
}
