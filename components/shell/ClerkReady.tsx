'use client';

import { useAuth } from '@clerk/nextjs';
import { type ReactNode, useCallback, useEffect, useRef } from 'react';

import { CLERK_LATE, WhenClerkReady, type WhenReady } from './whenClerkReady';

/** Longest a signed-in-looking browser waits for clerk-js before giving up. */
// biome-ignore lint/style/useComponentExportOnlyModules: the timeout and the provider that uses it are one unit; the test imports the constant
export const GIVE_UP_MS = 5000;

/**
 * Rendered only inside ClerkProvider. The gate opens once clerk-js has loaded
 * AND `getToken()` has resolved: `isLoaded` alone does not promise the expired
 * `__session` has been replaced, and `getToken()` is what fetches a fresh token
 * when the cached one is expired. A `getToken()` rejection still opens the gate.
 *
 * If the wait gives up first (slow clerk-js), callers settle as they would
 * have; when the gate opens later, `CLERK_LATE` tells them to ask again.
 */
export function ClerkReadyProvider({ children }: { children: ReactNode }) {
  const { isLoaded, getToken } = useAuth();
  const gate = useRef<{ promise: Promise<void>; open: () => void; started: boolean }>(
    null,
  );
  if (!gate.current) {
    let open = () => {};
    gate.current = {
      promise: new Promise<void>((resolve) => (open = resolve)),
      open,
      started: false,
    };
  }

  useEffect(() => {
    const g = gate.current;
    if (!isLoaded || !g || g.started) return;
    g.started = true;
    void Promise.resolve()
      .then(() => getToken())
      .catch(() => null)
      .then(g.open);
  }, [isLoaded, getToken]);

  const whenReady = useCallback<WhenReady>(async () => {
    const promise = gate.current?.promise ?? Promise.resolve();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const gaveUp = await Promise.race([
      promise.then(() => false),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(true), GIVE_UP_MS);
      }),
    ]);
    clearTimeout(timer);
    if (gaveUp) void promise.then(() => window.dispatchEvent(new Event(CLERK_LATE)));
  }, []);
  return <WhenClerkReady value={whenReady}>{children}</WhenClerkReady>;
}
