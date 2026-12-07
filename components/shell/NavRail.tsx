import Link from 'next/link';

import { type NavLink, PRIMARY_LINKS, YOURS_LINKS } from '@/lib/nav/links';
import { cn } from '@/lib/utils/cn';
import { Eyebrow } from '../ui/Eyebrow';
import { Wordmark } from '../ui/Wordmark';

/**
 * The desktop rail (D67).
 *
 * 208px on `bg.panel` at `--radius-sm`, inset from the ground — a floating
 * panel, not a bordered sidebar. Measured off Spotify's shell, which is why a
 * dense list UI reads there as a media player rather than an admin console.
 *
 * 🔴 208px, not the spec's 236px. Task 18 measured the rail's width cost in a
 * browser at 1280px against a league board carrying 10 seats and 10 rounds:
 * the 236px rail left the board container 902px and its poster cells 62.7 to
 * 80.1px, well under the ~110px legibility floor, so the decision rule in
 * spec §11.4 fired. 208px returns 28px to the content — 930px of container,
 * poster cells 66 to 81.1px — and still clears the rail's own content, whose
 * widest label ("Award shows") measures 184px inside the 208px frame with no
 * wrap. The 28px is not what makes that board legible: the desktop
 * `DraftBoard` table compresses rather than scrolling (its `w-24` columns are
 * a hint, not a floor), and the league page sheds another 64px to its own
 * `max-w-6xl` and `p-8`. Both are the real constraint and neither is the
 * rail's to fix. The components that do scroll or wrap — `Shelf` and
 * `RosterStrip` — were measured at the same widths and never fall below
 * their 160px floor.
 *
 * `pathname` is a prop rather than a `usePathname()` call so the rail renders
 * in Storybook without a router, and so every active state is a story rather
 * than something only reachable by navigating.
 *
 * `primary` and `yours` default to the real destination lists. The props exist
 * so both the empty and the populated "Yours" state are testable and
 * storyable — not as speculative API. `/list` is the first `yours` page to
 * ship, so the default data now exercises the grouped state as well.
 */
export function NavRail({
  pathname,
  primary = PRIMARY_LINKS,
  yours = YOURS_LINKS,
}: {
  pathname: string;
  primary?: NavLink[];
  yours?: NavLink[];
}) {
  return (
    <nav
      aria-label="Main"
      // 🔴 `h-full`, not a height value. The rail is the first child of
      // AppShell's `xl:flex` row and its wrapper already stretches; the <nav>
      // itself was `height: auto`, so the card stopped after the seventh link
      // and left ~1200px of ground below it on the dashboard at 1440x900. D67
      // asks for a floating panel and a panel occupies its column. Nothing is
      // added to fill the space — empty surface is the point, and inventing
      // rail content to justify the height would be the wrong fix.
      className="bg-bg-panel rounded-sm flex h-full w-[208px] flex-col gap-6 p-3"
    >
      <Link
        prefetch={false}
        href="/"
        aria-label="Cinemadraft, home"
        className="text-text-primary focus-visible:outline-accent-fill px-2 py-1 focus-visible:outline-2"
      >
        <Wordmark size="sm" />
      </Link>
      <Group links={primary} pathname={pathname} />
      <Group links={yours} pathname={pathname} label="Yours" />
    </nav>
  );
}

function isCurrent(href: string, pathname: string) {
  return href === '/' ? pathname === '/' : pathname.startsWith(href);
}

function Group({
  links,
  pathname,
  label,
}: {
  links: NavLink[];
  pathname: string;
  label?: string;
}) {
  const visible = links.filter((link) => link.ready);
  if (visible.length === 0) return null;
  return (
    <div>
      {label ? <Eyebrow className="px-2 pb-2">{label}</Eyebrow> : null}
      <ul className="flex flex-col gap-1">
        {visible.map((link) => {
          const current = isCurrent(link.href, pathname);
          return (
            <li key={link.href}>
              {/* 🔴 `transition-[color,background-color]`, not `transition-colors`.
                  Tailwind 4 expands `transition-colors` to include `outline-color`,
                  so the focus ring animated from `currentColor` to carmine over
                  150ms and every Tab showed a grey ring first. Measured: the rail
                  links read `rgb(92, 85, 102)` at focus and `accent.fill` 500ms
                  later, while the wordmark link above — same focus classes, no
                  transition — read `accent.fill` immediately. The token was always
                  correct; only the ring's first frame was wrong. */}
              <Link
                prefetch={false}
                href={link.href}
                aria-current={current ? 'page' : undefined}
                className={cn(
                  'focus-visible:outline-accent-fill flex min-h-11 items-center gap-3 rounded-sm px-2 text-sm transition-[color,background-color] focus-visible:outline-2',
                  current
                    ? // Two signals: the surface step and the carmine edge.
                      'bg-bg-surface text-text-primary shadow-[inset_2px_0_0_0_var(--color-accent-fill)]'
                    : 'text-text-secondary hover:text-text-primary hover:bg-bg-surface',
                )}
              >
                <NavIcon path={link.path} />
                {link.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function NavIcon({ path }: { path: string }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 24 24"
      className="h-[18px] w-[18px] shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={path} />
    </svg>
  );
}
