import { AppShell } from '@/components/shell/AppShell';

/**
 * The application shell.
 *
 * The shell is a floating rail plus a content panel on a darker ground (D67),
 * with bottom tabs and a More sheet on a phone (D75).
 *
 * 🔴 This layout reads no session, and must not. Film pages are cached on the
 * CDN, and one `headers()` or `cookies()` call here makes every page under
 * `(app)` dynamic. Who is signed in comes from the browser: `AppShell` calls
 * `useViewer()`, which asks `/api/me` only when a session cookie is present.
 * `app/(app)/layout.test.tsx` pins the absence of the imports.
 */
export default function AppLayout({ children }: LayoutProps<'/'>) {
  return <AppShell>{children}</AppShell>;
}
