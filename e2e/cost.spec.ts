import { expect, test } from '@playwright/test';

/**
 * What a visit costs the host.
 *
 * Every `<Link>` in view prefetches its route by default, and each prefetch is a
 * `?_rsc=` request that runs a function on Vercel. A scraper loading one film
 * page used to trigger a fan of them for the shell's tabs; this pins that a page
 * load fetches no other route. A link that should prefetch needs a reason and a
 * change to this test, not a default.
 */
const LA_LA_LAND = '313369';

test.describe('request cost', () => {
  test.skip(!process.env.TMDB_API_KEY, 'TMDB_API_KEY not configured');

  // Two shells render, one per breakpoint (rail vs tab bar), and a hidden link
  // does not prefetch, so each viewport only exercises its own.
  for (const [name, viewport] of [
    ['desktop', { width: 1280, height: 800 }],
    ['mobile', { width: 390, height: 844 }],
  ] as const) {
    test.describe(name, () => {
      test.use({ viewport });

      test('a signed-out film page fetches no other route', async ({ page }) => {
        const requests: string[] = [];
        page.on('request', (request) => requests.push(request.url()));

        await page.goto(`/films/${LA_LA_LAND}`);
        await page.waitForLoadState('networkidle');

        // Guard the guard: the page really loaded, so an empty list is not an
        // empty capture.
        expect(requests.some((url) => url.includes(`/films/${LA_LA_LAND}`))).toBe(true);
        expect(requests.filter((url) => new URL(url).searchParams.has('_rsc'))).toEqual(
          [],
        );
      });
    });
  }
});
