import type { Metadata } from 'next';
import Link from 'next/link';
import { Header } from '@/components/layout/Header';
import { RecentlyDeletedCommunities } from '@/components/community/RecentlyDeletedCommunities';

export const metadata: Metadata = {
  title: 'Recently deleted communities | CoopLumen',
  description: 'Restore a community you deleted by mistake while the restore period is open.',
};

export default function RecentlyDeletedPage() {
  return (
    <div className="min-h-screen bg-gray-50 dark:bg-[#0a0a0a]">
      <Header />
      <main className="px-4 py-8 sm:px-6 lg:px-8" aria-label="Recently deleted communities">
        <div className="mx-auto max-w-3xl">
          <h1 className="text-3xl font-bold tracking-tight text-gray-900 dark:text-white">
            Recently deleted
          </h1>
          <p className="mt-2 mb-6 text-gray-600 dark:text-gray-400">
            Communities you administer can be restored for a limited time after deletion.{' '}
            <Link href="/communities" className="underline">
              Back to communities
            </Link>
          </p>
          <RecentlyDeletedCommunities />
        </div>
      </main>
    </div>
  );
}
