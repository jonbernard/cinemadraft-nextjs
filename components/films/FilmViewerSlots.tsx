'use client';

import { deleteReview } from '@/actions/reviews/delete-review';
import { saveReview } from '@/actions/reviews/save-review';
import { setWatched } from '@/actions/watchlist/set-watched';

import { patchFilmViewer, useFilmViewer } from './useFilmViewer';
import { WatchedToggle } from './WatchedToggle';
import { YourReview } from './YourReview';

/**
 * The film page's two personal pieces, filled in by the browser.
 *
 * The page is cached for everyone, so on the server and before hydration both
 * render nothing, for everyone; that is what keeps the HTML identical.
 */
export function FilmWatchedSlot({ tmdbId, title }: { tmdbId: string; title: string }) {
  const { status, watched } = useFilmViewer(tmdbId);
  if (status !== 'signed-in') return null;

  return (
    <WatchedToggle
      tmdbId={tmdbId}
      title={title}
      watched={watched}
      onChange={async (input) => {
        const result = await setWatched(input);
        if (result.ok) patchFilmViewer(tmdbId, { watched: result.data.watched });
        return result;
      }}
      // One film, a whole header's worth of room, and the surface the
      // owner complained about: the words go on the control itself. No
      // tooltip beside them — two mechanisms saying the same thing.
      hint="label"
    />
  );
}

export function FilmReviewSlot({ tmdbId, title }: { tmdbId: string; title: string }) {
  const { status, review } = useFilmViewer(tmdbId);
  // `loading` is only known after hydration (the server and first client
  // render both say signed out), so reserving the room cannot mismatch. It
  // keeps Credits from jumping when the section arrives.
  if (status === 'loading') {
    return (
      <div
        aria-hidden="true"
        data-testid="film-review-placeholder"
        className="min-h-32"
      />
    );
  }
  if (status !== 'signed-in') return null;

  return (
    <YourReview
      tmdbId={tmdbId}
      title={title}
      review={review}
      onSave={async (input) => {
        const result = await saveReview(input);
        if (result.ok) patchFilmViewer(tmdbId, { review: result.data });
        return result;
      }}
      onDelete={async (input) => {
        const result = await deleteReview(input);
        if (result.ok) patchFilmViewer(tmdbId, { review: null });
        return result;
      }}
    />
  );
}
