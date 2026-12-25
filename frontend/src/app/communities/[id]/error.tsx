'use client';

import Link from 'next/link';

export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div role="alert">
      <h2>Something went wrong</h2>
      <p>{error?.message}</p>
      <button onClick={() => reset()}>Try again</button>
      <Link href="/communities">Back to communities</Link>
    </div>
  );
}
