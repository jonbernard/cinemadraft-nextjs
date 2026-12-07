import { describe, expect, it } from 'vitest';

import { canonical } from '@/lib/seo';
import robots from './robots';

describe('robots', () => {
  it('allows the homepage and its share image only', () => {
    expect(robots()).toEqual({
      rules: { userAgent: '*', allow: ['/$', '/opengraph-image'], disallow: '/' },
      sitemap: canonical('/sitemap.xml'),
    });
  });
});
