'use client';

import { usePathname } from 'next/navigation';
import {
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';

import { hasSessionHint, SESSION_HINT_ATTRIBUTE } from '@/lib/session-hint';
import type { NotificationItem } from './NotificationBell';
import { askAgainWhenClerkReady, CLERK_LATE, WhenClerkReady } from './whenClerkReady';

type Me = {
  isSignedIn: boolean;
  isAdmin: boolean;
  notifications: NotificationItem[];
  unreadCount: number;
};

const SIGNED_OUT: Me = {
  isSignedIn: false,
  isAdmin: false,
  notifications: [],
  unreadCount: 0,
};

/** Fired when something other than navigation may have changed the session cookie. */
export const SESSION_CHANGED = 'cinemadraft:session-changed';

const subscribeToSession = (onChange: () => void) => {
  window.addEventListener(SESSION_CHANGED, onChange);
  return () => window.removeEventListener(SESSION_CHANGED, onChange);
};

/**
 * Does the browser look signed in? Re-read on every render, on route changes
 * (`usePathname`) and on `SESSION_CHANGED`. The server snapshot is `false`:
 * cached HTML is the signed-out page. Shared by every client piece that
 * learns about the member in the browser.
 */
export function useSessionHint(): boolean {
  usePathname();
  return useSyncExternalStore(
    subscribeToSession,
    () => hasSessionHint(document.cookie),
    () => false,
  );
}

/** One attempt, then one retry; `null` means both failed. */
async function fetchMe(): Promise<Me | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetch('/api/me');
      if (response.ok) return (await response.json()) as Me;
    } catch {
      // fall through to the retry
    }
  }
  return null;
}

/**
 * Who is signed in, learned in the browser.
 *
 * The shell is part of cached pages, so the server cannot know. A browser with
 * no session cookie is signed out without a request; one with a hint asks
 * `/api/me`.
 *
 * The hint is re-read on every render, which includes every route change
 * (`usePathname`) and `refresh()` (called when the log-out action resolves), so
 * signing out or in without a hard reload is noticed. Reading a cookie string
 * is free; a request happens only when there is a hint and no answer yet, so a
 * signed-out page load, or a navigation where nothing changed, makes none. A
 * failed request (retried once) leaves the shell signed out and is tried again
 * on the next route change.
 *
 * The server snapshot is `false`: cached HTML is the signed-out shell, and
 * `lib/session-hint.ts`' inline script hides its account controls before paint
 * for a browser that has a session.
 */
export function useViewer() {
  const pathname = usePathname();
  const [tick, setTick] = useState(0);
  const hint = useSessionHint();
  const [me, setMe] = useState<Me | null>(null);
  const [failed, setFailed] = useState(false);
  const inFlight = useRef(false);
  const whenReady = useContext(WhenClerkReady);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `pathname` and `tick` are triggers, not inputs; each re-runs the check below.
  useEffect(() => {
    if (!hint) {
      setMe(null);
      setFailed(false);
      return;
    }
    if (me !== null || inFlight.current) return;
    inFlight.current = true;
    setFailed(false);
    let live = true;
    void askAgainWhenClerkReady(fetchMe, whenReady).then((result) => {
      inFlight.current = false;
      if (!live) return;
      setMe(result);
      setFailed(result === null);
    });
    return () => {
      live = false;
      inFlight.current = false;
    };
  }, [hint, me, pathname, tick, whenReady]);

  // The inline script stamped the attribute at first paint, hiding "Log in" for
  // a browser with a session. Keep it true to what we learned: hidden only while
  // there is a hint and no verdict, so a dead session (hint cookie, server says
  // signed out) still gets its way in.
  const status = !hint
    ? ('signed-out' as const)
    : me === null
      ? failed
        ? ('signed-out' as const)
        : ('loading' as const)
      : me.isSignedIn
        ? ('signed-in' as const)
        : ('signed-out' as const);
  useEffect(() => {
    document.documentElement.toggleAttribute(
      SESSION_HINT_ATTRIBUTE,
      status !== 'signed-out',
    );
  }, [status]);

  // clerk-js loaded after we gave up waiting: forget the answer and ask again.
  useEffect(() => {
    const again = () => setMe(null);
    window.addEventListener(CLERK_LATE, again);
    return () => window.removeEventListener(CLERK_LATE, again);
  }, []);

  // Re-render so the hint is read again; the effect above does the rest.
  const refresh = useCallback(async () => {
    setTick((value) => value + 1);
    window.dispatchEvent(new Event(SESSION_CHANGED));
  }, []);

  const viewer = status === 'signed-in' && me ? me : SIGNED_OUT;

  return {
    status,
    isAdmin: viewer.isAdmin,
    notifications: viewer.notifications,
    unreadCount: viewer.unreadCount,
    refresh,
  };
}
