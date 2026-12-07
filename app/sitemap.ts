import type { MetadataRoute } from 'next';

import { canonical } from '@/lib/seo';

/**
 * Indexing is homepage-only (owner's decision, 2026-12-07), so the sitemap is
 * one static URL. 🔴 It must import no data layer: a crawler fetching it should
 * cost nothing, and `sitemap.test.ts` pins that.
 */
export default function sitemap(): MetadataRoute.Sitemap {
  return [{ url: canonical('/') }];
}
