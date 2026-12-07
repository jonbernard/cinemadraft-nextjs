# Hosting cost fix: Cloudflare in front, then decide

Source: `docs/superpowers/specs/` · 2026-12-07 · Status: draft for owner approval

## Why

A site with dozens of real visitors tripped every Vercel Hobby limit in
November 2026: "Function Invocations increased by 145×", "CDN Requests
increased by 86×", 130% of the 10 GB Fast Origin Transfer, and 100% of the
200,000 Runtime Cache Writes. Vercel threatened to pause the team, so the
owner upgraded to Pro ($20/month). Neon billed $6 for compute on top.

**Goal: back to $0 a month without the site pausing.** The owner's words
(intake form, 2026-12-07): "If we think the cloudflare blocking will fix most
of my issues, I'm ok with adding it to the vercel setup and hopefully dropping
down to the free tier of vercel." And later the same day: "I don't really care
about indexing. I think at most the homepage is necessary, and I don't think
we even need a sitemap… we should probably fix the no caching on the vercel
side of things."

## What we know

### The traffic (Vercel metrics, 2026-11-30 to 2026-12-07, team `jon-bernard`)

| Measure | Value |
|---|---|
| Function invocations, whole team | 262,770; **cinemadraft is 261,275 of them** (`pkt-payload` 1,495; the other two projects ~0) |
| Requests reaching Vercel, cinemadraft | 398,137 in 7 days, about **1.7 M a month** against Hobby's 1 M CDN requests |
| The spike | 123,562 invocations on **2026-12-06**, 92,849 of them in one 4-hour window through the **Singapore** edge (`sin1`) |
| Who | Up to **1,805 distinct IPs per 15 minutes**, each sending a few requests, all claiming to be desktop Chrome (versions 130 to 154, Windows and Mac). A distributed scraper, not a person and not a polite crawler. Polite crawlers are small: MJ12bot 8.4 k, Googlebot (66.249.66.x) ~3 k |
| What it hits | `/films/[film]` 92.5 k; then `/browse`, `/leagues`, `/award-shows` and `/` about **19 k each**, `/watchlist`, `/how-it-works`, `/profile` and `/list` about **10 k each**, sign-in and sign-up 18 k |
| Referrer | `cinemadraft.com` on 196 k of them: the requests come from inside pages the scraper already loaded |
| Transfer | `/films/[film]`: **1.33 GB** of Fast Origin Transfer in 7 days (359 MB in the spike window); every other route is under 40 MB |
| Bypass | `next.cinemadraft.com` is still attached to the project and served 3,102 invocations; it is DNS-only, so Cloudflare would never see it |

The nav routes' near-identical counts, plus the in-site referrer, point to the
scraper running the page's JavaScript, so that every film page it loads fires
Next's link prefetch for each tab in the shell. That is an inference, not a
measurement: Vercel's `requestPath` drops the query string, so `_rsc`
prefetches cannot be told apart from page loads.

### The site (curl, 2026-12-07)

| Fact | Evidence |
|---|---|
| DNS is on Cloudflare; the apex and `www` are **not** proxied | Cloudflare nameservers; responses carry `server: Vercel` |
| Every public page renders per request, uncached | `cache-control: private, no-cache, no-store`, `x-vercel-cache: MISS` on `/`, `/films`, `/award-shows`, a film page |
| Why | `app/(app)/layout.tsx` reads the signed-in user (`getCurrentUser()`) for the header, and so do the film, browse, award-show and home pages (watched badge, own review, leagues). Reading the session makes a route dynamic |
| A film page is ~400 KB of HTML | `/films/arrival-329865`: 399,239 bytes |
| The sitemap (1,383 URLs, 247 KB) and the film OG images render per request | `max-age=0`, `MISS`. Static metadata files are cached (the home OG image is a `HIT`) |
| Vercel's origin certificate expires 2027-02-22 | Let's Encrypt; Vercel renews about 30 days before |

## Goals, non-goals, anti-goals

**Goals**
- $0 a month: Vercel Hobby and Neon Free, or a home server.
- Indexing: the homepage only (owner). Pasted links keep unfurling where the
  unfurler doesn't obey `robots.txt` (Facebook, iMessage, Slack); see Risks.
- Everything that works today still works: Clerk sign-in and its webhook, iCal
  feeds, live rooms and draft boards, the `award-entry` skill's
  `/api/revalidate` call.

**Non-goals**
- Moving the award-show logos off Vercel Blob.
- Preview deployments of `dev` (owner chose production only).

**Anti-goals (a failure even if the bill drops)**
- A signed-in member's page cached and served to someone else.
- Clerk webhooks, calendar subscriptions or the award-import refresh silently
  answered by a Cloudflare challenge page.
- Signed-out viewers seeing award-night scores that are hours out of date.

## Constraints

- **Cloudflare Free.** Bot Fight Mode cannot be skipped by any rule and "may
  challenge API or mobile app traffic", so it stays **off**: it would hit the
  Clerk webhook and calendar clients. Five WAF custom rules; one rate-limit
  rule (10 s window, per IP, so useless against 1,800 IPs). The minimum Edge
  TTL a Free cache rule can force is unconfirmed (2 hours is likely), so only
  cache what can safely be stale for hours.
- **Vercel Hobby over a limit** makes the feature unavailable until 30 days
  pass: in practice the site goes down. It is never billed.
- **Neon Free:** 100 CU-hours and 1 GB storage per project
  (neon.com/pricing, read 2026-12-07); over the limit, compute is suspended
  until the next period. Launch has no monthly minimum.
- **Vercel discourages a proxy in front of it.** It works, but the domain page
  may show "Invalid Configuration", and the Cloudflare→Vercel leg must be
  HTTPS: SSL mode **Full (strict)**, never Flexible (redirect loop).
- **Clerk's DNS records** (`clerk.`, `accounts.`, `clkmail.`, DKIM) stay
  DNS-only, as the cutover runbook already says.
- **Request volume can only be cut before Vercel.** Caching inside Vercel turns
  invocations and origin transfer into cache hits, but every hit is still a
  CDN request, and the scraper alone projects past Hobby's 1 M.
- **Roles.** Dashboard, DNS and billing steps are the owner's. Code, checks
  and CLI reads are the agent's.

## Approaches

| # | Approach | Cost | Trade-off |
|---|---|---|---|
| **1 ✅** | **Cloudflare in front of Vercel, measure 7 days, downgrade. Move to the NAS only if the numbers say so.** | $0 if it works | Unsupported-but-common proxy setup; a bot wave that gets through still pauses the site on Hobby |
| 2 | Move to the NAS now (Cloudflare Tunnel, Postgres in Docker) | $0 + power | 1–2 days of work; home internet becomes a dependency |
| 3 | Small cloud server (Hetzner, about €4.50/month) | ~$5 | Owner tolerates home outages, so this buys nothing they asked for |

**Chosen: 1** (owner, 2026-12-07). Every Cloudflare setting in it carries over
to approach 2 unchanged.

## Design

### Step 0: baseline (done 2026-12-07)

The tables above are the baseline. The owner adds Neon's month-to-date
CU-hours and storage size from the Neon console.

### Phase 1a: Cloudflare (owner, about an hour)

1. **Close the bypass first.** In Clerk → Webhooks, read the endpoint URL. If
   it is on `next.cinemadraft.com`, change it to `cinemadraft.com` and send a
   test event. Then, in Vercel → Domains, make `next.cinemadraft.com` redirect
   to `cinemadraft.com` (a platform redirect, which runs no function).
2. **Proxy on** for `cinemadraft.com` and `www`. SSL/TLS mode Full (strict).
   Clerk records stay grey.
3. **Bots.**
   - AI Crawl Control: Training → Block; Search → Allow; Agent → Allow.
   - Bot Fight Mode → Off.
   - **WAF custom rule 1, "challenge the scraper":** Managed Challenge when
     the country is not the US or Canada, **and** the request is not from a
     verified bot, **and** the path does not start with `/api/`. A real
     visitor abroad ticks a box once; a headless scraper usually can't. `/api/`
     is exempt, which keeps the Clerk webhook, iCal and `/api/revalidate` out
     of it. *Call made without asking: the league is US-based. Correct the
     country list if not.*
4. **Cache rules**, Edge TTL overriding the origin: `/robots.txt`,
   `/sitemap.xml`, and any path containing `/opengraph-image`, 1 day each. The
   query string stays in the cache key, which is what versions OG image URLs.
   Tiered Cache on if the Free dashboard offers it. **No rule touches HTML.**
5. **Web Analytics:** automatic setup for the zone.
6. **After 48 hours,** Security → Analytics: if traffic from US or Canadian
   IPs still looks like the scraper (spoofed Chrome, thousands of IPs), add a
   second rule. Candidates, cheapest first: challenge its ASNs; challenge
   requests with no `Accept-Language` header. Nothing on speculation.

### Phase 1a code (agent, one PR into `dev`)

- **Remove Vercel Analytics:** `<Analytics />` in `app/layout.tsx` and the
  `@vercel/analytics` dependency (`npm uninstall`, then `npm run lock`).
- **Homepage-only indexing:** `app/robots.ts` allows `/` (exact) and the home
  OG image and disallows the rest; `app/sitemap.ts` lists only the homepage,
  with no database read, so it builds as a static file. *Call made without
  asking:* a one-line static sitemap rather than deleting it, because a deleted
  `/sitemap.xml` falls through to the `[...notFound]` page, and that page runs
  a function for every crawler that still asks. The two sitemap tests shrink
  to match.
- **Stop prefetching the shell's tabs:** `prefetch={false}` on the shell's
  navigation links (`components/shell/`). A scraper that runs JavaScript then
  costs one invocation per page instead of about nine. Real members lose a few
  hundred milliseconds on the first tap of a tab. *Call made without asking;*
  it is the cheapest lever in the plan.

### Phase 1b: cache public pages on Vercel (in scope; owner, 2026-12-07: "2-A")

Public pages are dynamic only because they read the session on the server. The
change: render the signed-out page on the server and fill in the signed-in
parts in the browser (the header's account bits and notifications; the film
page's watched badge and own review). Scope: the shell and the film pages,
which took 92.5 k of the week's 261 k invocations and nearly all the transfer.
Browse, award shows and home keep their own session reads and stay dynamic.

**Mechanism (settled while planning, 2026-12-07):**
- **Vercel CDN cache headers, not ISR.** `Vercel-CDN-Cache-Control` on
  `/films/*`, tagged `films`. Vercel: "CDN cache reads and writes are free";
  Hobby's ISR read/write allowances are not published, and a film page is
  about 77 ISR write units (8 KB each) per regeneration.
- **Purge on write.** The Prisma write hook and `/api/revalidate` invalidate
  the `films` tag next to the Runtime Cache tag, so a winner entered on award
  night reaches signed-out film pages on their next request (anti-goal 3).
- **The proxy skips film pages.** `proxy.ts` ran **263,414** times in the
  baseline week (`vercel.middleware_invocation.count`, a separate meter), and
  it runs *before* the CDN cache. Once film pages read no session, the matcher
  leaves `/films/*` out, except requests carrying `next-action` (the page's
  server actions still need Clerk).
- **Signed-in state comes from two small endpoints,** `/api/me` (shell) and
  `/api/films/[tmdbId]/mine` (watched, own review). The browser calls them
  only when a session cookie is visible to it, so a scraper running the page's
  JavaScript costs no extra invocation.

- Payoff: film-page renders, transfer and proxy runs become cache hits.
- Limits: it does not reduce CDN requests (see Constraints); signed-in members
  see their personal bits a moment after the page paints.
- Size: 1–2 days with tests, the biggest code change in this design.
- Order: after Phase 1a is deployed and its checks are green, so the day-7
  numbers can say which change moved what.

### Checks after Phase 1a (each one can go red)

| Check | Green | Red means |
|---|---|---|
| `curl -sI https://cinemadraft.com/` | `server: cloudflare`, `cf-cache-status: DYNAMIC` | Proxy off, or HTML being cached |
| Same with `Cookie: __session=x` | still `DYNAMIC`, never `HIT` | Anti-goal 1 |
| `/robots.txt` twice | second response `HIT` | Cache rule not matching |
| A film's `og:image` URL twice | second `HIT` | Cache rule not matching |
| `curl -A "GPTBot/1.2"` on `/` | 403 | AI training bots get through |
| `curl -A "facebookexternalhit/1.1"` on a film page | 200 with `og:image` | Link previews broken |
| Clerk → Webhooks → send test event, endpoint on the apex | 2xx | Webhook challenged (anti-goal 2) |
| An iCal feed URL | 200 `text/calendar` | Calendar subscribers challenged |
| `POST /api/revalidate` with no secret | the app's own 404 `not found`, not a Cloudflare page | award-import refresh blocked |
| A live-room stream with `curl -N` | `text/event-stream`, or the app's 204 off air | Streams broken behind the proxy |
| `next.cinemadraft.com` | 308 to the apex | Bypass still open |
| Sign in through the browser | Lands signed in | Clerk broken |
| Vercel metrics, 48 h after deploy: `sin1` invocations | down at least 90% from the baseline's daily average | The rule isn't catching the scraper |
| Same window: `/browse` invocations ÷ `/films/[film]` invocations | well under the baseline's 0.21 | Prefetches still firing |

### The day-7 gate

Projected month = 7-day total × 30/7, from Vercel metrics.

**Pass** when every metric projects under **70%** of its Hobby allowance:
Function Invocations 1,000,000; CDN Requests 1,000,000; Fast Origin Transfer
10 GB; Active CPU 4 h; Provisioned Memory 360 GB-h; Runtime Cache writes
200,000 (the figure in Vercel's warning; it is not on the Hobby docs page).
Neon must also project under 70 of its 100 CU-hours. The 30% headroom is for
award season (January to March), when live rooms keep functions and the
database busy for hours at a time.

- **Pass:** owner downgrades Vercel to Hobby and Neon to Free (storage under
  1 GB, read at step 0). Re-check the week after the Golden Globes.
- **Fail:** stay on Vercel Pro through the Oscars (owner, 2026-12-07:
  "1-B"), then Phase 2 after the season, around mid-March 2027. No host
  move during award season.

### Phase 2: the NAS (only if the gate fails, and not before the Oscars)

- **Host:** UGREEN DXP4800 Plus, UGOS Pro, Docker. Already always on and on a
  UPS. x86, so images build on GitHub's runners with no cross-compiling.
- **Compose services:** `app` (Next.js standalone image from GHCR), `db`
  (postgres:17 on a NAS volume), a one-shot `migrate` (`prisma migrate
  deploy`) that `app` waits on, `cloudflared` (token tunnel), an updater that
  pulls new images, and a nightly `pg_dump -Fc` into a NAS share. The owner's
  existing **Backrest** setup carries that share off-site.
- **Deploy:** merge to `main` → GitHub Actions builds and pushes to GHCR
  (free; the repo is public) → the NAS pulls. **Never a self-hosted runner:**
  on a public repo, a fork's pull request could run code on the NAS.
- **App changes:** `output: 'standalone'` per
  `node_modules/next/dist/docs/01-app/02-guides/self-hosting.md`. `lib/db.ts`
  already picks `PrismaPg` for any non-Neon URL. The public-read cache turns
  itself off outside Vercel (`dbCacheEnabled()`), so reads go to local
  Postgres, which costs nothing.
- **Network:** no router ports opened. The tunnel serves the apex and `www`.
  Postgres listens on the LAN only, so the `award-entry` skill can still write
  from the MacBook at home. Never expose it through the tunnel.
- **Cutover:** a quiet hour; `pg_dump` from Neon's unpooled URL, `pg_restore`
  on the NAS, row counts compared with `scripts/row-counts.sh`; point DNS at
  the tunnel. Vercel and Neon stay on their free tiers for 7 days as the
  rollback (switch DNS back), then get deleted.
- **Monitoring:** a free external uptime check that emails on downtime.
- **Unchanged:** Clerk, TMDB, the Blob-hosted logos, CI.

## Decisions (owner, 2026-12-07)

1. A failed day-7 gate means staying on Vercel Pro through the Oscars and
   moving afterwards.
2. Phase 1b (Vercel-side caching) is in scope now.
3. Shrinking the film page is a **separate** design and plan; this one does
   not touch the film page's content.

## Risks

- **Vercel certificate renewal behind the proxy** falls around 2027-01-23. If
  Vercel cannot renew through Cloudflare, Full (strict) starts failing. Check
  the expiry date in late January. Fallbacks: grey-cloud the record for the
  renewal, or drop to Full (not strict) for a day.
- **The scraper may come back from US IPs** that pass the country rule. Step 6
  and the 48-hour check exist to catch that.
- **Unfurlers that obey `robots.txt`** (Twitterbot) stop previewing film links
  once only the homepage is allowed. Facebook, iMessage and Slack are
  unaffected.
- **The production `*.vercel.app` alias** also bypasses Cloudflare. It served
  nothing in the baseline week, so it is left open.

## Left to the builder

The exact Cloudflare click paths; the order of the checks; which shell links
get `prefetch={false}`; for Phase 2, the updater mechanism, image layout,
backup retention, and which uptime service.
