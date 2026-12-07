// A private Next internal — there is no public equivalent that evaluates a
// remotePatterns entry the same way `/_next/image` does. Acceptable, but a
// Next minor can move or rename this path, and the failure mode is a
// module-not-found error here that has nothing to do with what actually
// changed.
import { matchRemotePattern } from 'next/dist/shared/lib/match-remote-pattern';
import { describe, expect, it } from 'vitest';

import nextConfig from './next.config';

/**
 * One URL per shape that exists in the production database, measured
 * 2026-08-24: 323 `img.clerk.com`, 51 `s.gravatar.com`, 4 `googleusercontent`,
 * plus TMDB artwork on every film surface.
 *
 * A host missing from `remotePatterns` is not a build failure — it is a 400
 * from `/_next/image` on the one page that renders it, which is why this is a
 * test and not something to eyeball.
 */
const PRODUCTION_IMAGE_URLS = [
  'https://image.tmdb.org/t/p/w500/kqjL17yufvn9OVLyXYpvtyrFfak.jpg',
  'https://img.clerk.com/eyJ0eXBlIjoiZGVmYXVsdCIsImlpZCI6Imluc18zSHNSUDRPeUhkUWlNZXNMMmdWWEJlIn0',
  'https://s.gravatar.com/avatar/12b5fcf15a6c8314007bdb3840999f68?s=480&r=pg&d=mp',
  'https://lh6.googleusercontent.com/-hFz9f6lgKus/AAAAAAAAAAI/photo.jpg',
  'https://5d9wubvvsbkemktm.public.blob.vercel-storage.com/award-shows/ace.jpg',
];

describe('images.remotePatterns', () => {
  it.each(PRODUCTION_IMAGE_URLS)('allows %s', (url) => {
    const patterns = nextConfig.images?.remotePatterns ?? [];
    expect(patterns.some((pattern) => matchRemotePattern(pattern, new URL(url)))).toBe(
      true,
    );
  });

  it('does not allow an arbitrary host', () => {
    const patterns = nextConfig.images?.remotePatterns ?? [];
    expect(
      patterns.some((pattern) =>
        matchRemotePattern(pattern, new URL('https://evil.test/avatar.png')),
      ),
    ).toBe(false);
  });

  // `**.googleusercontent.com` would match both of these — an unbounded
  // wildcard matches any depth of subdomain, so it does not stop an attacker
  // suffixing the real domain, and it does not require the specific `lh*`
  // prefix Google actually serves profile photos from.
  it('does not allow a host that merely suffixes googleusercontent.com', () => {
    const patterns = nextConfig.images?.remotePatterns ?? [];
    expect(
      patterns.some((pattern) =>
        matchRemotePattern(
          pattern,
          new URL('https://evil.googleusercontent.com.attacker.test/x.png'),
        ),
      ),
    ).toBe(false);
  });

  it('does not allow a googleusercontent.com subdomain outside lh*', () => {
    const patterns = nextConfig.images?.remotePatterns ?? [];
    expect(
      patterns.some((pattern) =>
        matchRemotePattern(pattern, new URL('https://evil.googleusercontent.com/x.png')),
      ),
    ).toBe(false);
  });
});

describe('htmlLimitedBots', () => {
  // One CDN-cached HTML serves every User-Agent, so link-preview bots must get
  // metadata in <head> from it: streaming metadata has to be off for everyone.
  it('treats every user agent as HTML-limited', () => {
    expect(nextConfig.htmlLimitedBots).toEqual(/.*/);
    expect(nextConfig.htmlLimitedBots?.test('Mozilla/5.0 Chrome/130')).toBe(true);
  });
});

describe('headers', () => {
  // The CDN caches film pages for a day; `purgePublicCaches` purges the tag.
  // One segment only: `/films` and `/films/a/b` must not carry it.
  it('caches /films/:film on the CDN, tagged for the purge', async () => {
    const rules = await nextConfig.headers?.();
    expect(rules?.map((r) => r.source)).toEqual(['/films/:film']);
    expect(rules?.[0]?.headers).toEqual([
      {
        key: 'Vercel-CDN-Cache-Control',
        value: 'max-age=86400, stale-while-revalidate=86400',
      },
      { key: 'Vercel-Cache-Tag', value: 'films' },
    ]);
  });
});
