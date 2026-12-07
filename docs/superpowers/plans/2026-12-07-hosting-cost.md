# Hosting Cost Fix Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. **OWNER** steps are dashboards, DNS, billing and credentials; an agent never runs a command that changes Vercel, Cloudflare, Clerk or DNS without the owner approving that exact command.

**Goal:** Get cinemadraft back under Vercel Hobby and Neon Free by stopping the scraper at Cloudflare and making film pages cacheable on Vercel.

**Architecture:** Phase 1a puts Cloudflare (Free) in front of Vercel with a country challenge, AI-crawler blocking and edge caching of robots/sitemap/OG images, plus three small code cuts (Vercel Analytics, sitemap to the homepage only, no tab prefetch). Phase 1b moves the signed-in parts of the shell and the film page into the browser, so `/films/*` can carry `Vercel-CDN-Cache-Control`, skip `proxy.ts`, and be purged by tag on every write. A day-7 gate then decides: downgrade, or stay on Pro until after the Oscars.

**Tech Stack:** Next.js 16.4 App Router, Clerk 7, Prisma 7, `@vercel/functions` 3.9 (`invalidateByTag`), Vitest, Playwright, Cloudflare Free, Vercel CLI 68.7 via `npx`.

**Spec:** `docs/superpowers/specs/2026-12-07-hosting-cost-design.md`

## Global Constraints

- Work in a worktree: `npm run agent:up hosting`, then `eval` the printed exports. Finish with `npm run agent:down -- hosting --env-only` (the `--` is load-bearing).
- The spec and this plan were written untracked in the main checkout. Copy both into the worktree and make them the branch's first commit.
- One PR per worktree into `dev`, created with `GH_TOKEN="$(gh auth token --user jonbernard)"`. `dev` → `main` uses "Create a merge commit".
- Lockfile: after `npm uninstall`, run `npm run lock`. Never commit a lockfile produced by a bare macOS `npm install`.
- Tests run with `DATABASE_URL` exported to the worktree's own port and `E2E_TEST_AUTH` unset for unit runs.
- Read the matching guide in `node_modules/next/dist/docs/` before writing Next code (proxy: `01-app/03-api-reference/03-file-conventions/proxy.md`; CDN: `01-app/02-guides/cdn-caching.md`).
- Every new test is watched red against a deliberately broken implementation, then restored (AGENTS.md: "mutate the implementation, watch the test go red, restore").
- Vercel CLI: `npx -y vercel@68.7.0 … --scope jon-bernard -p cinemadraft-nextjs`.
- Baseline (2026-11-30 → 12-07) to compare against: function invocations 261,275; proxy (middleware) invocations 263,414; requests 398,137; `/films/[film]` invocations 92,512 and 1.33 GB Fast Origin Transfer; `sin1` invocations 154,852; `/browse` ÷ `/films/[film]` = 0.21.

## Review Focus

1. **A signed-in member's film page HTML carries their data** and gets cached for everyone. Expected: the server HTML of `/films/<slug>` is byte-identical signed in and signed out. Test: Task 9 step 1.
2. **A winner is entered on award night and a signed-out film page still shows the old points.** Expected: every write invalidates the `films` tag. Test: Task 10 step 1.
3. **A signed-in member sees "Sign in" flash before their avatar,** or a signed-out visitor sees a loading placeholder. Expected: no session cookie → signed-out shell at first paint; session cookie → neutral placeholder, then avatar. Test: Task 8 step 1 (unit) and step 6 (e2e).
4. **A scraper running the page's JavaScript still costs extra invocations.** Expected: a signed-out film page load makes zero `_rsc` requests and zero `/api/me` or `/api/films/*/mine` requests. Test: Task 3 and Task 9 step 6 (`e2e/cost.spec.ts`).
5. **Removing the layout's session read silently turns other pages static** (built once, never refreshed). Expected: the `next build` route table is unchanged apart from the routes this plan means to change. Test: Task 12 step 1.

---

## Phase 1a: code

### Task 1: Remove Vercel Analytics

**Files:**
- Modify: `app/layout.tsx:1,41`
- Modify: `package.json`, `package-lock.json`

- [ ] **Step 1:** Delete the `Analytics` import and `<Analytics />` from `app/layout.tsx`.
- [ ] **Step 2:** `npm uninstall @vercel/analytics`, then `npm run lock`.
- [ ] **Step 3:** Run `git grep -n "@vercel/analytics"`. Expected: no output. Run `npm run typecheck && npm run lint`. Expected: pass.
- [ ] **Step 4:** Commit: `chore(analytics): drop Vercel Analytics; Cloudflare Web Analytics replaces it`.

### Task 2: Index the homepage only

**Files:**
- Modify: `app/robots.ts`, `app/sitemap.ts`, `app/sitemap.test.ts`
- Create: `app/robots.test.ts`
- Delete: `app/sitemap.production.test.ts`, and its entry in `vitest.ci.config.mts` (~line 114)

**Interfaces:**
- Produces: `robots()` returns `{ rules: { userAgent: '*', allow: ['/$', '/opengraph-image'], disallow: '/' }, sitemap: canonical('/sitemap.xml') }`; `sitemap()` returns `[{ url: canonical('/') }]` and imports nothing from `lib/db.ts` or any repository.

- [ ] **Step 1: Write the failing tests.** `app/robots.test.ts`: `robots().rules` deep-equals the value above. `app/sitemap.test.ts`, replacing its contents: `sitemap()` returns exactly one entry whose `url` is `canonical('/')`; and the module graph check: `sitemap.ts` source does not match `/lib\/(db|repositories|services)/`.
- [ ] **Step 2:** `npx vitest run app/robots.test.ts app/sitemap.test.ts`. Expected: FAIL (robots allows `/` today; sitemap lists 1,383 URLs).
- [ ] **Step 3:** Implement both. Keep `robots.ts`'s header comment's point (not a security boundary) and rewrite the rest of its comment around the owner's decision: indexing is homepage-only (2026-12-07).
- [ ] **Step 4:** Delete `app/sitemap.production.test.ts` and its `vitest.ci.config.mts` entry. Run `npx vitest run app/ test/route-protection.test.ts`. Expected: PASS. Mutate `sitemap()` to add `/films`; watch the test go red; restore.
- [ ] **Step 5:** Commit: `feat(seo): index the homepage only; the sitemap is one static URL`.

### Task 3: The shell's tabs stop prefetching

**Files:**
- Modify: the `next/link` usages in `components/shell/TabBar.tsx`, `NavRail.tsx`, `MoreSheet.tsx` (and any other shell link the test below catches)
- Create: `e2e/cost.spec.ts`

- [ ] **Step 1: Write the failing e2e test** `e2e/cost.spec.ts › "a signed-out film page fetches no other route"`: collect every request on `page.on('request')`, `goto` a seeded film page, wait for `networkidle`, then `expect(requests.filter(r => new URL(r).searchParams.has('_rsc'))).toEqual([])`. Run it against a production build (the Playwright config already builds one).
- [ ] **Step 2:** `npx playwright test e2e/cost.spec.ts`. Expected: FAIL, listing `_rsc` requests for the tab routes.
- [ ] **Step 3:** Add `prefetch={false}` to each shell `<Link>` the failure lists.
- [ ] **Step 4:** Re-run. Expected: PASS. Mutate one link back to the default prefetch; watch red; restore.
- [ ] **Step 5:** Commit: `perf(shell): tabs fetch on tap, not on every page load`.

### Task 4: An edge check script

**Files:**
- Create: `scripts/check-edge.sh`

**Interfaces:**
- Produces: `bash scripts/check-edge.sh <origin> <film-path> <ical-path> <stream-path>`; prints one `PASS`/`FAIL` line per check and exits 1 if any check fails.

- [ ] **Step 1:** Write the script with `curl -s -o /dev/null -D -`. One line per row of the spec's "Checks after Phase 1a" table that curl can run (all except Clerk's test event and the browser sign-in). Each line asserts the green value from the table:
  - `/`: `server: cloudflare` and `cf-cache-status: DYNAMIC`. Same request with `Cookie: __session=x`: never `HIT`.
  - `/robots.txt` and the film's `og:image` URL (scraped from the page's `og:image` meta): second request `HIT`.
  - `GPTBot/1.2` user agent: 403. `facebookexternalhit/1.1`: 200 and the body contains `og:image`.
  - The iCal path: 200 and `content-type: text/calendar`.
  - `POST /api/revalidate` with `{}`: status 404 and body exactly `not found` (the app's answer, not a Cloudflare page).
  - The stream path with `curl -N --max-time 5`: `content-type: text/event-stream` or status 204.
  - `https://next.cinemadraft.com/`: status 308 and `location: https://cinemadraft.com/`.
- [ ] **Step 2:** Run it against today's site (`bash scripts/check-edge.sh https://cinemadraft.com /films/arrival-329865 <ical> <stream>`). Expected: FAILs on `server: cloudflare`, the HITs, GPTBot and `next.`; PASS on the rest. That is the script proving it can go red.
- [ ] **Step 3:** Commit: `chore(ops): scripts/check-edge.sh for the Cloudflare checks`.

### Task 5: Ship Phase 1a

- [ ] **Step 1:** `npm run verify`, then the full e2e suite in CI shape (`npm run test:e2e`). Expected: all green.
- [ ] **Step 2:** Push the branch; open a PR into `dev` titled `Phase 1a: cut what the scraper costs`. Wait for CI green.
- [ ] **Step 3: OWNER:** merge into `dev`, then merge `dev` → `main` (merge commit). Confirm the production deployment is live.

## Phase 1a: Cloudflare (OWNER, about an hour)

### Task 6: Put Cloudflare in front

- [ ] **Step 1:** Clerk → Webhooks: note the endpoint URL. If it is on `next.cinemadraft.com`, change it to `https://cinemadraft.com/api/webhooks/clerk` and send a test event. Expected: 2xx.
- [ ] **Step 2:** Vercel → cinemadraft-nextjs → Domains: set `next.cinemadraft.com` to redirect (308) to `cinemadraft.com`.
- [ ] **Step 3:** Cloudflare → DNS: proxy (orange cloud) `cinemadraft.com` and `www`. Leave `clerk.`, `accounts.`, `clkmail.` and the DKIM records grey. SSL/TLS → mode **Full (strict)**.
- [ ] **Step 4:** Security: AI Crawl Control → Training: Block; Search: Allow; Agent: Allow. Bot Fight Mode: **Off**.
- [ ] **Step 5:** WAF → Custom rules → create "Challenge the scraper": expression `(not ip.src.country in {"US" "CA"} and not cf.client.bot and not starts_with(http.request.uri.path, "/api/"))`, action **Managed Challenge**.
- [ ] **Step 6:** Caching → Cache Rules → create "Static-ish files": `(http.request.uri.path in {"/robots.txt" "/sitemap.xml"} or http.request.uri.path contains "/opengraph-image")` → Eligible for cache, Edge TTL **Ignore cache-control header and use this TTL: 1 day**. Turn on Tiered Cache (Smart) if the Free dashboard offers it.
- [ ] **Step 7:** Web Analytics → enable the automatic setup for the zone.

### Task 7: Check, then watch for 48 hours (AGENT, with OWNER for two checks)

- [ ] **Step 1:** `bash scripts/check-edge.sh https://cinemadraft.com /films/arrival-329865 <ical> <stream>`. Expected: every line PASS.
- [ ] **Step 2: OWNER:** Clerk → Webhooks → send test event to the apex endpoint: 2xx. Sign in through the browser: lands signed in.
- [ ] **Step 3:** After 48 hours, pull the same Vercel metrics as the baseline for the 48-hour window. Expected: `sin1` invocations per day down ≥ 90% from the baseline's 22,122/day; `/browse` ÷ `/films/[film]` well under 0.21. Record the numbers in `docs/PROGRESS.md` under a new "Hosting cost" heading.
- [ ] **Step 4: OWNER + AGENT:** Cloudflare → Security → Analytics. If US or Canadian traffic still looks like the scraper (spoofed Chrome across thousands of IPs), add one more custom rule: challenge its top ASNs. Nothing is added otherwise.

## Phase 1b: cache film pages on Vercel

Starts once Task 7 step 1 is all PASS.

### Task 8: The shell learns who's signed in from the browser

**Files:**
- Create: `app/api/me/route.ts`, `app/api/me/route.test.ts`, `lib/session-hint.ts`, `lib/session-hint.test.ts`, `components/shell/useViewer.ts`, `components/shell/useViewer.test.tsx`
- Modify: `app/(app)/layout.tsx`, `app/(app)/layout.test.tsx`, `components/shell/AppShell.tsx` (+ its test and stories), `e2e/support/session.ts`, `test/route-protection.ts`

**Interfaces:**
- Produces: `GET /api/me` → `200 application/json` `{ isSignedIn: boolean; isAdmin: boolean; notifications: NotificationItem[]; unreadCount: number }` with `Cache-Control: private, no-store`. Signed-out (including `AccountLinkError`) → `{ isSignedIn: false, isAdmin: false, notifications: [], unreadCount: 0 }`.
- Produces: `hasSessionHint(cookie: string): boolean` in `lib/session-hint.ts`: true iff the cookie string has a non-empty `__session`, a `__client_uat` other than `0`, or `__cinemadraft_test_hint=1`.
- Produces: `useViewer(): { status: 'signed-out' | 'loading' | 'signed-in'; isAdmin: boolean; notifications: NotificationItem[]; unreadCount: number; refresh(): Promise<void> }` in `components/shell/useViewer.ts`. Without a hint it returns `signed-out` on the first render and never fetches.
- `AppShell`'s props `isSignedIn`, `isAdmin`, `notifications` and `unreadCount` are removed; it reads `useViewer()`.

- [ ] **Step 1: Write the failing tests.**
  - `session-hint.test.ts`: `''` → false; `'__client_uat=0'` → false; `'__client_uat=1733500000'` → true; `'__session=eyJ'` → true; `'__session='` → false; `'__cinemadraft_test_hint=1'` → true.
  - `route.test.ts` (db project): signed-out request → the signed-out body above; a signed-in seeded user with two notifications, one unread → `isSignedIn: true`, `notifications.length === 2`, `unreadCount === 1`; response header `cache-control` contains `no-store`.
  - `useViewer.test.tsx`: with `document.cookie` empty, first render `status === 'signed-out'` and `fetch` never called; with `__client_uat=1`, first render `status === 'loading'`, then `signed-in` after a mocked `/api/me`.
  - `layout.test.tsx`: the layout module imports neither `@/lib/auth` nor `@/lib/repositories/notifications`.
- [ ] **Step 2:** `npx vitest run lib/session-hint.test.ts components/shell/useViewer.test.tsx 'app/(app)/layout.test.tsx'` and the route test against the worktree database. Expected: FAIL (nothing exists; the layout still imports auth).
- [ ] **Step 3:** Implement `hasSessionHint`, `GET /api/me` (reuse `getCurrentUser` and `notificationRepository` exactly as the layout does today), and `useViewer` (one fetch per mount, `refresh` after any notification action resolves).
- [ ] **Step 4:** Make `app/(app)/layout.tsx` render `<AppShell>{children}</AppShell>` with no session read. `AppShell` and its children render from `useViewer()`. In `loading`, the account slot keeps its size and shows neither "Sign in" nor an avatar.
- [ ] **Step 5:** `e2e/support/session.ts`: wherever it writes `__cinemadraft_test_session`, also write `__cinemadraft_test_hint=1` with `httpOnly: false`. Add `/api/me` to `test/route-protection.ts` as public.
- [ ] **Step 6:** Add to `e2e/cost.spec.ts`: "a signed-out film page never asks who is signed in" (no request to `/api/me`); and to `e2e/signed-in.spec.ts`: a signed-in member's shell shows their account control, and the "Sign in" link is never visible (poll from first paint until `networkidle`).
- [ ] **Step 7:** Run the unit suite, then `npx playwright test e2e/cost.spec.ts e2e/signed-in.spec.ts e2e/nav.spec.ts e2e/auth.spec.ts`. Expected: PASS. Mutations, each watched red then restored: `hasSessionHint` always true (cost spec red); always false (signed-in spec red).
- [ ] **Step 8:** Commit: `feat(shell): signed-in state comes from /api/me, so the layout reads no session`.

### Task 9: The film page's personal bits load in the browser

**Files:**
- Create: `app/api/films/[tmdbId]/mine/route.ts` (+ `route.test.ts`), `components/films/useFilmViewer.ts`, `components/films/FilmViewerSlots.tsx` (+ tests)
- Modify: `app/(app)/films/[film]/page.tsx`, `components/films/YourReview.tsx` (becomes client-renderable), `test/route-protection.ts`, `e2e/cost.spec.ts`, `e2e/films.spec.ts`, `e2e/watchlist.spec.ts`

**Interfaces:**
- Consumes: `hasSessionHint` (Task 8); `isFilmWatched(tmdbId: string, userId: number | null): Promise<boolean>`; `loadMyReview(tmdbId: string, userId: number | null): Promise<MyReview | null>`.
- Produces: `GET /api/films/[tmdbId]/mine` → `{ isSignedIn: boolean; watched: boolean; review: MyReview | null }`, `Cache-Control: private, no-store`.
- Produces: `useFilmViewer(tmdbId: string): { status: 'signed-out' | 'loading' | 'signed-in'; watched: boolean; review: MyReview | null }` (client). No session hint → `signed-out`, no fetch. With a hint, one fetch per `tmdbId` per page load, shared by every caller (memoised promise).
- Produces: `<FilmWatchedSlot tmdbId title />` (in the banner, where the toggle is today) and `<FilmReviewSlot tmdbId title />` (in the left column, where `YourReview` is today), both client, both rendering nothing unless `signed-in`, wired to the existing `setWatched`, `saveReview` and `deleteReview` actions.
- The page exports `export const dynamic = 'force-dynamic'` and no longer imports `getCurrentUser`.

- [ ] **Step 1: Write the failing tests.**
  - `route.test.ts`: signed-out → `{ isSignedIn: false, watched: false, review: null }`; a seeded user who watched and reviewed the film → `watched: true` and `review.review` equals the seeded text.
  - Review Focus 1: render `/films/<seeded slug>` HTML through the production build twice in `e2e/films.spec.ts`, once with `request` signed out and once with a test-auth session whose user has a seeded review of that film. Assert the two bodies are equal after stripping per-request nonces, and that neither contains the seeded review text.
- [ ] **Step 2:** Run them. Expected: FAIL (no endpoint; the signed-in HTML contains the review).
- [ ] **Step 3:** Implement the endpoint, `useFilmViewer` and the two slots. In `page.tsx`, drop `getCurrentUser`, `isFilmWatched` and `loadMyReview`; `FilmBanner` loses `isSignedIn` and `watched` and renders `<FilmWatchedSlot>`; `<FilmReviewSlot>` replaces the `user ? <YourReview …/> : null` block. A unit test pins that two slots on one page make one request. Add `/api/films/[tmdbId]/mine` to `test/route-protection.ts` as public.
- [ ] **Step 4:** Run `npx playwright test e2e/films.spec.ts e2e/watchlist.spec.ts e2e/cost.spec.ts`. Expected: PASS; marking a film watched and saving a review still work signed in.
- [ ] **Step 5:** Mutation: put `getCurrentUser()` back into the page and render the review server-side. Watch Review Focus 1 go red; restore.
- [ ] **Step 6:** Extend `e2e/cost.spec.ts`'s signed-out film test to also assert no request to `/api/films/`.
- [ ] **Step 7:** Commit: `feat(films): the film page renders the same for everyone; personal bits load after`.

### Task 10: Cache `/films/*` on Vercel's CDN and purge it on every write

**Files:**
- Modify: `next.config.ts` (+ `next.config.test.ts`), `lib/external/cache.ts` (+ `cache.test.ts`), `lib/db.ts`, `app/api/revalidate/route.ts` (+ test)

**Interfaces:**
- Produces: `FILMS_TAG = 'films'` and `purgePublicCaches(): Promise<void>` in `lib/external/cache.ts`. When `dbCacheEnabled()`, it runs `expireCached(DB_TAG)` and `invalidateByTag(FILMS_TAG)` (from `@vercel/functions`). Otherwise it runs `expireCached(DB_TAG)` only.
- `next.config.ts` `headers()` adds, for `source: '/films/:film'` (one segment): `Vercel-CDN-Cache-Control: max-age=86400, stale-while-revalidate=86400` and `Vercel-Cache-Tag: films`.
- `lib/db.ts`'s write hook and `POST /api/revalidate` call `purgePublicCaches()` in place of `expireCached(DB_TAG)`.

- [ ] **Step 1: Write the failing tests.**
  - `next.config.test.ts`: `await nextConfig.headers()` contains an entry with `source: '/films/:film'` carrying both headers above, exactly.
  - `cache.test.ts`: with `VERCEL=1` and `@vercel/functions` mocked, `purgePublicCaches()` calls `invalidateByTag('films')` once; with `VERCEL` unset it does not.
  - The existing write-hook tests ("model and raw writes purge, reads do not"): extend so a model write and a `$executeRaw` each call `purgePublicCaches`, and a read does not.
  - The revalidate route test: a valid request calls `purgePublicCaches`.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement. Keep the hook's existing `ponytail:` note about `$transaction` and add one line: every write purges all film pages; upgrade path is purging only on scoring tables if writes ever outnumber film views.
- [ ] **Step 4:** Run them. Expected: PASS. Mutation: drop `invalidateByTag` from `purgePublicCaches`; watch red; restore.
- [ ] **Step 5:** Commit: `perf(films): cache film pages on Vercel's CDN, purged by tag on every write`.

### Task 11: `proxy.ts` skips film page reads

**Files:**
- Modify: `proxy.ts` (`config.matcher`), `proxy.test.ts`

**Interfaces:**
- Produces: `config.matcher` = the existing general pattern with `films/<one segment>` added to its negative lookahead (`/((?!_next|films/[^/]+$|[^?]*\.(?:…)).*)`), the existing `'/(api|trpc)(.*)'`, and `{ source: '/films/:film', has: [{ type: 'header', key: 'next-action' }] }`.

- [ ] **Step 1: Write the failing test** in `proxy.test.ts`, using `unstable_doesProxyMatch` from `next/experimental/testing/server`: `/films/arrival-329865` → false; the same URL with header `next-action: abc` → true; `/films` → true; `/leagues` → true; `/api/films/329865/mine` → true; `/api/me` → true.
- [ ] **Step 2:** Run it. Expected: FAIL on the first case.
- [ ] **Step 3:** Change the matcher. Update the file's comment: film pages read no session (Task 9), so Clerk's context is needed there only for server actions.
- [ ] **Step 4:** Run it plus `npx playwright test e2e/films.spec.ts e2e/watchlist.spec.ts`. Expected: PASS (watching a film and saving a review are server actions on `/films/*`, so they prove the `next-action` branch). Mutation: drop the `has` entry; the watchlist spec goes red; restore.
- [ ] **Step 5:** Commit: `perf(proxy): film page reads skip Clerk's middleware`.

### Task 12: Ship Phase 1b

- [ ] **Step 1:** On the branch's parent commit, save the route table from `npm run build`; save it again on the branch. Diff them. Expected: the only changes are `/films/[film]` staying `ƒ` (now `force-dynamic`) and the new `/api/me` and `/api/films/[tmdbId]/mine`. Any other route that changed from `ƒ` to `○` or `●` gets `export const dynamic = 'force-dynamic'`, with a comment saying why.
- [ ] **Step 2:** `npm run verify`, then the full e2e suite in CI shape. Expected: green.
- [ ] **Step 3:** PR into `dev` titled `Phase 1b: film pages cache on Vercel`. CI green. **OWNER** merges into `dev`.
- [ ] **Step 4:** On the `dev` deployment (use the `vercel:access-protected-vercel-deployment` skill if it answers 401): request a film page twice. Expected: second response `x-vercel-cache: HIT`. Then `npx -y vercel@68.7.0 cache invalidate --tag films --scope jon-bernard` (OWNER approves), request again. Expected: not `HIT` (`STALE` or `MISS`). If the first expectation fails, the tag or header did not attach through `next.config.ts`: move the tag to `addCacheTag('films')` inside the page, and stop to tell the owner before trying anything else.
- [ ] **Step 4a: the in-app purge.** `purgePublicCaches` is mocked in every unit test, and a missing purge context resolves as a silent no-op, so the CLI purge above does not prove app code can purge. Request a film page until `x-vercel-cache: HIT`. **OWNER** provides the secret or runs: `POST /api/revalidate` with body `{"secret":…,"abbreviation":…}` (the call `award-import refresh` makes). Request the film page again. Expected: `MISS`, not `HIT` or `STALE`. If it is still `HIT`, the purge did nothing: stop and tell the owner.
- [ ] **Step 5: OWNER:** merge `dev` → `main` (merge commit). Run `bash scripts/check-edge.sh …` against production. Expected: all PASS, and the `__session` cookie line still never `HIT`.
- [ ] **Step 6:** Sign in on production in a browser (OWNER): avatar appears, no "Sign in" flash; mark a film watched; reload; it stays watched.

## The gate

### Task 13: Day 7 after Task 5 (OWNER + AGENT)

- [ ] **Step 1:** Pull 7-day totals: `vercel.function_invocation.count`, `vercel.middleware_invocation.count`, `vercel.request.count`, `vercel.function_invocation.fot_total_bytes`, `vercel.function_invocation.function_cpu_time_ms`; the owner reads Runtime Cache writes and Provisioned Memory from the Usage tab, and Neon CU-hours and storage from the Neon console.
- [ ] **Step 2:** Project each to 30 days (× 30/7). **Pass** when each is under 70% of Hobby: invocations 1,000,000 (counting middleware too, unless the Usage tab shows Vercel does not); requests 1,000,000; transfer 10 GB; Active CPU 4 h; Provisioned Memory 360 GB-h; Runtime Cache writes 200,000; Neon under 70 CU-hours and storage under 1 GB.
- [ ] **Step 3, pass: OWNER** downgrades Vercel to Hobby and Neon to Free. Put a reminder on the calendar for the week after the Golden Globes (~2027-01-17) to repeat steps 1–2, and one for ~2027-01-23 to check Vercel's origin certificate renewed behind the proxy. Ask Vercel directly, since `cinemadraft.com` now answers with Cloudflare's certificate: `echo | openssl s_client -connect 216.150.1.1:443 -servername cinemadraft.com 2>/dev/null | openssl x509 -noout -enddate`. Expected: a date after 2027-02-22. If not, grey-cloud the apex for the renewal (spec, Risks).
- [ ] **Step 3, fail:** stay on Pro through the Oscars. Phase 2 (the NAS) gets its own plan after the season, from the spec's Phase 2 section.
- [ ] **Step 4:** Record the numbers and the outcome in `docs/PROGRESS.md` and `docs/DECISIONS.md`.
