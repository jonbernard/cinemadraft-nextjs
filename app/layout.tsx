import type { Metadata } from 'next';
import { canonical, SITE_URL, TITLE_TEMPLATE } from '@/lib/seo';
import { sessionHintScript } from '@/lib/session-hint';
import { fontVariables } from '@/theme/fonts';
import { Providers } from './providers';
import './globals.css';

/**
 * The metadata every page inherits (P15.T6).
 *
 * `metadataBase` is what lets a route return a relative OG image path and get
 * an absolute URL in the markup — without it Next warns and emits the path
 * unresolved, which no scraper follows. `title.template` means a route sets
 * only its own name; the suffix is applied here so it cannot drift page to
 * page.
 */
export const metadata: Metadata = {
  metadataBase: SITE_URL,
  title: { default: 'Cinemadraft', template: TITLE_TEMPLATE },
  description:
    'Draft a team of films before awards season and score points as they pick up nominations and wins.',
  alternates: { canonical: canonical('/') },
  openGraph: {
    siteName: 'Cinemadraft',
    type: 'website',
    locale: 'en_US',
  },
  twitter: { card: 'summary_large_image' },
};

/**
 * `suppressHydrationWarning` is required, not cosmetic: `InitColorSchemeScript`
 * (see providers.tsx) stamps data-mui-color-scheme onto <html> before React
 * hydrates, so the server markup and the first client render legitimately
 * differ on this one element. The session-hint script does the same with
 * `data-session-hint`.
 */
export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    <html lang="en" className={fontVariables} suppressHydrationWarning>
      <head>
        {/* 🔴 Before first paint, in the shared HTML: marks `<html>` when a
            session cookie exists so `globals.css` can hide the signed-out
            account controls from a member (`useViewer` takes over after
            hydration). No cookie, or no JavaScript: the signed-out shell
            stands. No CSP exists to block it. */}
        {/* biome-ignore lint/security/noDangerouslySetInnerHtml: a constant string built from lib/session-hint.ts, no user input. */}
        <script dangerouslySetInnerHTML={{ __html: sessionHintScript }} />
      </head>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
