'use client';

import React, { useMemo, useState } from 'react';
import { CommunityCard, type DiscoverableCommunity } from '@/components/community/CommunityCard';
import { useTranslation } from '@/hooks/useLocale';

interface CommunityListProps {
  initialCommunities: DiscoverableCommunity[];
  itemsPerPage?: number;
  onJoin?: (id: string) => void;
}

function SearchIcon(): React.JSX.Element {
  return (
    <svg
      className="h-5 w-5 text-gray-400"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <circle cx="9" cy="9" r="6" />
      <path d="m14 14 4 4" />
    </svg>
  );
}

export function CommunityList({
  initialCommunities,
  itemsPerPage = 6,
  onJoin,
}: CommunityListProps): React.JSX.Element {
  const { t } = useTranslation();
  const [searchQuery, setSearchQuery] = useState('');
  const [currentPage, setCurrentPage] = useState(1);

  const handleSearchChange = (e: React.ChangeEvent<HTMLInputElement>): void => {
    setSearchQuery(e.target.value);
    setCurrentPage(1);
  };

  const filteredCommunities = useMemo(() => {
    if (!searchQuery.trim()) return initialCommunities;
    const lowerQuery = searchQuery.toLowerCase();
    return initialCommunities.filter(
      (c) =>
        c.name.toLowerCase().includes(lowerQuery) ||
        (c.description?.toLowerCase().includes(lowerQuery) ?? false)
    );
  }, [initialCommunities, searchQuery]);

  const totalPages = Math.ceil(filteredCommunities.length / itemsPerPage);
  const paginatedCommunities = filteredCommunities.slice(
    (currentPage - 1) * itemsPerPage,
    currentPage * itemsPerPage
  );

  return (
    <div className="flex w-full flex-col gap-6">
      <div className="relative max-w-md">
        <label htmlFor="community-search" className="sr-only">
          {t('community.searchCommunities')}
        </label>
        <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3">
          <SearchIcon />
        </div>
        <input
          id="community-search"
          type="search"
          value={searchQuery}
          onChange={handleSearchChange}
          placeholder={t('community.searchPlaceholder')}
          className="block w-full rounded-lg border border-gray-300 bg-white p-2.5 pl-10 text-sm text-gray-900 focus:border-blue-500 focus:ring-blue-500 dark:border-gray-700 dark:bg-gray-900 dark:text-white dark:placeholder-gray-400 dark:focus:border-blue-500 dark:focus:ring-blue-500"
        />
      </div>

      {filteredCommunities.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-gray-300 py-16 text-center dark:border-gray-800">
          <p className="text-lg font-medium text-gray-900 dark:text-gray-100">
            {t('community.noCommunitiesFound')}
          </p>
          <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
            {t('community.noCommunitiesMatching', { query: searchQuery })}
          </p>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {paginatedCommunities.map((community) => (
              <CommunityCard key={community.id} community={community} onJoin={onJoin} />
            ))}
          </div>

          {totalPages > 1 && (
            <div className="mt-8 flex items-center justify-center gap-4">
              <button
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                disabled={currentPage === 1}
                aria-label={t('community.previousPage')}
                className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800"
              >
                {t('community.previous')}
              </button>
              <span className="text-sm text-gray-600 dark:text-gray-400" aria-live="polite">
                {t('community.pageXofY', { currentPage, totalPages })}
              </span>
              <button
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                disabled={currentPage === totalPages}
                aria-label={t('community.nextPage')}
                className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800"
              >
                {t('community.next')}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
