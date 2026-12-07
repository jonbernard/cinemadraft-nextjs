'use client';

import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

import { hasSessionHint } from '@/lib/session-hint';

import type { NotificationItem } from './NotificationBell';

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

const noSubscription = () => () => {};

/**
 * Who is signed in, learned in the browser.
 *
 * The shell is part of cached pages, so the server cannot know. A browser with
 * no session cookie is signed out without a request; one with a hint asks
 * `/api/me` once. 🔴 The server snapshot is `null`, not `false`: the cached
 * HTML cannot know either, so it renders the account slot as loading rather
 * than as "Log in" for everyone, which a member would see flash.
 */
export function useViewer() {
  const hint = useSyncExternalStore(
    noSubscription,
    () => hasSessionHint(document.cookie),
    () => null,
  );
  const [me, setMe] = useState<Me | null>(null);

  const refresh = useCallback(async () => {
    try {
      const response = await fetch('/api/me');
      setMe(response.ok ? ((await response.json()) as Me) : SIGNED_OUT);
    } catch {
      setMe(SIGNED_OUT);
    }
  }, []);

  useEffect(() => {
    if (hint) void refresh();
  }, [hint, refresh]);

  const status =
    hint === null || (hint && me === null)
      ? ('loading' as const)
      : hint && me?.isSignedIn
        ? ('signed-in' as const)
        : ('signed-out' as const);
  const viewer = status === 'signed-in' && me ? me : SIGNED_OUT;

  return {
    status,
    isAdmin: viewer.isAdmin,
    notifications: viewer.notifications,
    unreadCount: viewer.unreadCount,
    refresh,
  };
}
