import { createContext } from 'react';

/**
 * Resolves once clerk-js has loaded (which refreshes an expired session token
 * as it does). The default resolves at once: with no ClerkProvider (e2e) there
 * is nothing to wait for.
 */
export type WhenReady = () => Promise<void>;
export const WhenClerkReady = createContext<WhenReady>(() => Promise.resolve());

/** Fired when clerk-js finished loading after the callers had given up waiting. */
export const CLERK_LATE = 'cinemadraft:clerk-late';

/**
 * Film pages and `/api/*` carry no Clerk handshake, so a ~60s session token
 * that expired while the tab was away reads as signed out. If the browser has a
 * session hint (the only time a caller asks) and the first answer says signed
 * out, wait for clerk-js to load and ask once more. The normal case adds
 * nothing; `ask` is the callers' own one-retry fetch, `null` meaning it failed.
 */
export async function askAgainWhenClerkReady<T extends { isSignedIn: boolean }>(
  ask: () => Promise<T | null>,
  whenReady: WhenReady,
): Promise<T | null> {
  const first = await ask();
  if (!first || first.isSignedIn) return first;
  await whenReady();
  return (await ask()) ?? first;
}
