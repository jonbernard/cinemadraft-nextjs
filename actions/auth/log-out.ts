'use server';

import { cookies } from 'next/headers';

import {
  isTestAuthEnabled,
  TEST_HINT_COOKIE,
  TEST_SESSION_COOKIE,
} from '@/lib/test-auth';

/**
 * Drop the test session (D82/D84).
 *
 * 🔴 Exists only because the e2e run has no Clerk, and therefore no
 * `UserButton` to sign out of. The cookie is `httpOnly`, so nothing on the
 * client can clear it — this is the one path that can.
 *
 * The flag check is not ceremony: this is a Server Action, so it is reachable
 * by POST from anywhere the bundle is served, and the guard is what makes it a
 * no-op rather than a public endpoint that deletes a cookie by name. In a
 * deployed environment `isTestAuthEnabled()` is false and the module it comes
 * from refuses to load on Vercel at all.
 *
 * Also drops `__cinemadraft_test_hint`, the readable cookie `useViewer` looks
 * at. No redirect: the caller (`AccountControl`) tells `useViewer` to re-read
 * the hint when this resolves, and the shell goes signed out where the reader
 * already is.
 */
export async function logOutOfTestSession(): Promise<void> {
  if (!isTestAuthEnabled()) return;
  const jar = await cookies();
  jar.delete(TEST_SESSION_COOKIE);
  jar.delete(TEST_HINT_COOKIE);
}
