'use client';

import { useContext, useEffect, useState } from 'react';
import { useSessionHint } from '@/components/shell/useViewer';
import {
  askAgainWhenClerkReady,
  CLERK_LATE,
  WhenClerkReady,
  type WhenReady,
} from '@/components/shell/whenClerkReady';
import type { MyReview } from '@/lib/services/reviews';

type Mine = { isSignedIn: boolean; watched: boolean; review: MyReview | null };

const SIGNED_OUT: Mine = { isSignedIn: false, watched: false, review: null };

/**
 * One request per film per page visit, however many slots ask: the promise is
 * what is shared. Dropped when the last slot for the film unmounts (other
 * pages mark films watched without telling us, so a return visit must ask
 * again) and when the session ends (the next member must not see the last
 * one's answer).
 */
const answers = new Map<string, Promise<Mine>>();
const listeners = new Set<() => void>();
/** Mounted slots per film. The answer lives only as long as someone is showing it. */
const mounted = new Map<string, number>();

async function askMine(tmdbId: string): Promise<Mine | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetch(`/api/films/${tmdbId}/mine`);
      if (response.ok) {
        const body = (await response.json()) as Mine;
        const review = body.review
          ? {
              ...body.review,
              updatedAt: body.review.updatedAt ? new Date(body.review.updatedAt) : null,
            }
          : null;
        return { ...body, review };
      }
    } catch {
      // fall through to the retry
    }
  }
  return null;
}

async function fetchMine(tmdbId: string, whenReady: WhenReady): Promise<Mine> {
  const mine = await askAgainWhenClerkReady(() => askMine(tmdbId), whenReady);
  if (mine) return mine;
  // Not remembered: the next mount asks again.
  answers.delete(tmdbId);
  return SIGNED_OUT;
}

// `patchFilmViewer` runs after a slot already asked, so its default is never used.
function load(
  tmdbId: string,
  whenReady: WhenReady = () => Promise.resolve(),
): Promise<Mine> {
  let answer = answers.get(tmdbId);
  if (!answer) {
    answer = fetchMine(tmdbId, whenReady);
    answers.set(tmdbId, answer);
  }
  return answer;
}

/**
 * After a member's own action succeeds, the shared answer moves with it, so
 * every slot shows the new state without a reload or another request.
 */
export function patchFilmViewer(tmdbId: string, patch: Partial<Mine>): void {
  answers.set(
    tmdbId,
    load(tmdbId).then((mine) => ({ ...mine, ...patch })),
  );
  for (const notify of listeners) notify();
}

/** For tests: forget everything. */
export function resetFilmViewer(): void {
  answers.clear();
  mounted.clear();
}

/**
 * What the member has done with this film, learned in the browser.
 *
 * No session hint (`useSessionHint`, the same one the shell uses) is
 * `signed-out` with no request. If the hint goes away (sign-out) the answer
 * is dropped and every slot disappears.
 */
export function useFilmViewer(tmdbId: string): {
  status: 'signed-out' | 'loading' | 'signed-in';
  watched: boolean;
  review: MyReview | null;
} {
  const hint = useSessionHint();
  const whenReady = useContext(WhenClerkReady);
  const [mine, setMine] = useState<Mine | null>(null);

  useEffect(() => {
    if (!hint) {
      answers.clear();
      setMine(null);
      return;
    }
    let live = true;
    let seen: Promise<Mine> | undefined;
    const read = () => {
      seen = load(tmdbId, whenReady);
      void seen.then((answer) => {
        if (live) setMine(answer);
      });
    };
    read();
    // Every slot hears this; only the first to see the stale answer clears it.
    const late = () => {
      if (answers.get(tmdbId) === seen) answers.delete(tmdbId);
      read();
    };
    window.addEventListener(CLERK_LATE, late);
    listeners.add(read);
    mounted.set(tmdbId, (mounted.get(tmdbId) ?? 0) + 1);
    return () => {
      live = false;
      window.removeEventListener(CLERK_LATE, late);
      listeners.delete(read);
      const left = (mounted.get(tmdbId) ?? 1) - 1;
      if (left > 0) {
        mounted.set(tmdbId, left);
      } else {
        mounted.delete(tmdbId);
        answers.delete(tmdbId);
      }
    };
  }, [hint, tmdbId, whenReady]);

  if (!hint) return { status: 'signed-out', watched: false, review: null };
  if (mine === null) return { status: 'loading', watched: false, review: null };
  return {
    status: mine.isSignedIn ? 'signed-in' : 'signed-out',
    watched: mine.watched,
    review: mine.review,
  };
}
