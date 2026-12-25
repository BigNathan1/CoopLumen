import type { MetadataRoute } from 'next';

const API_URL = (process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000').replace(/\/+$/, '');
const CAP = 50;

interface Community {
  id: string;
  updatedAt?: string;
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000';
  const entries: MetadataRoute.Sitemap = [
    { url: `${base}/`, lastModified: new Date() },
    { url: `${base}/communities`, lastModified: new Date() },
  ];

  try {
    const res = await fetch(`${API_URL}/api/v1/communities?limit=${CAP}`, { cache: 'no-store' });
    if (res.ok) {
      const data = await res.json();
      const list: Community[] = Array.isArray(data)
        ? data
        : (data?.data ?? data?.communities ?? []);
      for (const c of list.slice(0, CAP)) {
        entries.push({
          url: `${base}/communities/${c.id}`,
          lastModified: c.updatedAt ? new Date(c.updatedAt) : new Date(),
        });
      }
    }
  } catch {
    // ignore; sitemap still lists static routes
  }

  return entries;
}
