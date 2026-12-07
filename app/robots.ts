import type { MetadataRoute } from 'next';

import { canonical } from '@/lib/seo';

/**
 * Crawl rules.
 *
 * 🔴 Not a security boundary — `proxy.ts` is (D44). Indexing is homepage-only
 * (owner's decision, 2026-12-07): everything else is disallowed so a crawler
 * spends nothing on pages we do not want in a search result. A crawler that
 * ignores this file learns nothing it could not learn by requesting the URL
 * directly, and the proxy answers that request.
 *
 * `/$` allows only the exact root (Google's end-anchor); `/opengraph-image`
 * stays fetchable so shared-link previews of the homepage keep their image.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: '*',
      allow: ['/$', '/opengraph-image'],
      disallow: '/',
    },
    sitemap: canonical('/sitemap.xml'),
  };
}
