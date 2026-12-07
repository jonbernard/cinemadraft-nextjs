'use client';

import { useAuth } from '@clerk/nextjs';
import { type ReactNode, useCallback, useRef } from 'react';

import { WhenClerkReady, type WhenReady } from './whenClerkReady';

/** Longest a signed-in-looking browser waits for clerk-js before giving up. */
const GIVE_UP_MS = 5000;

/** Rendered only inside ClerkProvider. */
export function ClerkReadyProvider({ children }: { children: ReactNode }) {
  const { isLoaded } = useAuth();
  const gate = useRef<{ promise: Promise<void>; open: () => void }>(null);
  if (!gate.current) {
    let open = () => {};
    gate.current = { promise: new Promise<void>((resolve) => (open = resolve)), open };
  }
  if (isLoaded) gate.current.open();
  const whenReady = useCallback<WhenReady>(
    () =>
      Promise.race([
        gate.current?.promise ?? Promise.resolve(),
        new Promise<void>((resolve) => setTimeout(resolve, GIVE_UP_MS)),
      ]),
    [],
  );
  return <WhenClerkReady value={whenReady}>{children}</WhenClerkReady>;
}
