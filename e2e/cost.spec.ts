import { expect, type Page, test } from '@playwright/test';

/**
 * What a visit costs the host.
 *
 * Every `<Link>` in view prefetches its route by default, and each prefetch is a
 * `?_rsc=` request that runs a function on Vercel. A scraper loading one page
 * used to trigger a fan of them for the shell's tabs; this pins that a page
 * load fetches no other route. A link that should prefetch needs a reason and a
 * change to this test, not a default.
 *
 * Two cases, because CI has no TMDB key and no seeded film: the film page is
 * the real scraper target but skips there, so `/how-it-works` (which renders on
 * migrations plus `scripts/seed-e2e.mjs` alone, per `how-it-works.spec.ts`)
 * keeps the shell guarded on every push.
 */
const LA_LA_LAND = '313369';

/** Load a page, scroll to its end, give late viewport-triggered requests time to land. */
async function requestsAfterLoading(page: Page, path: string): Promise<string[]> {
  const requests: string[] = [];
  page.on('request', (request) => requests.push(request.url()));

  await page.goto(path);
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  // No clock: let the page settle rather than sleep. A frame after the scroll
  // lets the viewport observer see the newly visible links, and an idle
  // callback after that means the work it queued (the prefetches) has run.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestIdleCallback(() => resolve())),
      ),
  );

  // Guard the guard: the page really loaded, so an empty list is not an empty
  // capture.
  expect(requests.some((url) => new URL(url).pathname === path)).toBe(true);
  return requests;
}

const rscRequestsAfterLoading = async (page: Page, path: string) =>
  (await requestsAfterLoading(page, path)).filter((url) =>
    new URL(url).searchParams.has('_rsc'),
  );

// Two shells render, one per breakpoint (rail vs tab bar), and a hidden link
// does not prefetch, so each viewport only exercises its own.
for (const [name, viewport] of [
  ['desktop', { width: 1280, height: 800 }],
  ['mobile', { width: 390, height: 844 }],
] as const) {
  test.describe(`request cost (${name})`, () => {
    test.use({ viewport });

    test('a signed-out film page fetches no other route', async ({ page }) => {
      test.skip(!process.env.TMDB_API_KEY, 'TMDB_API_KEY not configured');
      expect(await rscRequestsAfterLoading(page, `/films/${LA_LA_LAND}`)).toEqual([]);
    });

    // The member's own watched mark and review load from `/api/films/…/mine`,
    // and only a browser with a session asks.
    test('a signed-out film page never asks for a member’s film data', async ({
      page,
    }) => {
      test.skip(!process.env.TMDB_API_KEY, 'TMDB_API_KEY not configured');
      const asked = (await requestsAfterLoading(page, `/films/${LA_LA_LAND}`)).filter(
        (url) => new URL(url).pathname.startsWith('/api/films/'),
      );
      expect(asked).toEqual([]);
    });

    test('a signed-out rulebook page fetches no other route', async ({ page }) => {
      expect(await rscRequestsAfterLoading(page, '/how-it-works')).toEqual([]);
    });

    // The shell learns who is signed in from `/api/me`, and only a browser
    // with a session cookie asks. A visitor with none (every scraper) must not
    // cost a function run for it.
    for (const [label, path, needsTmdb] of [
      ['film', `/films/${LA_LA_LAND}`, true],
      ['rulebook', '/how-it-works', false],
    ] as const) {
      test(`a signed-out ${label} page never asks who is signed in`, async ({ page }) => {
        test.skip(needsTmdb && !process.env.TMDB_API_KEY, 'TMDB_API_KEY not configured');
        const asked = (await requestsAfterLoading(page, path)).filter(
          (url) => new URL(url).pathname === '/api/me',
        );
        expect(asked).toEqual([]);
      });
    }
  });
}
