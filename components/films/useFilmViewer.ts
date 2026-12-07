'use client';

import { useEffect, useState } from 'react';

import { useSessionHint } from '@/components/shell/useViewer';
import type { MyReview } from '@/lib/services/reviews';

type Mine = { isSignedIn: boolean; watched: boolean; review: MyReview | null };

const SIGNED_OUT: Mine = { isSignedIn: false, watched: false, review: null };

/**
 * One request per film per page load, however many slots ask: the promise is
 * what is shared. Cleared when the session ends, so the next member never sees
 * the last one's answer.
 */
const answers = new Map<string, Promise<Mine>>();
const listeners = new Set<() => void>();

async function fetchMine(tmdbId: string): Promise<Mine> {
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
  // Not remembered: the next mount asks again.
  answers.delete(tmdbId);
  return SIGNED_OUT;
}

function load(tmdbId: string): Promise<Mine> {
  let answer = answers.get(tmdbId);
  if (!answer) {
    answer = fetchMine(tmdbId);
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
  const [mine, setMine] = useState<Mine | null>(null);

  useEffect(() => {
    if (!hint) {
      answers.clear();
      setMine(null);
      return;
    }
    let live = true;
    const read = () =>
      void load(tmdbId).then((answer) => {
        if (live) setMine(answer);
      });
    read();
    listeners.add(read);
    return () => {
      live = false;
      listeners.delete(read);
    };
  }, [hint, tmdbId]);

  if (!hint) return { status: 'signed-out', watched: false, review: null };
  if (mine === null) return { status: 'loading', watched: false, review: null };
  return {
    status: mine.isSignedIn ? 'signed-in' : 'signed-out',
    watched: mine.watched,
    review: mine.review,
  };
}
