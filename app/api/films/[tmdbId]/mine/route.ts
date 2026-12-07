import { AccountLinkError, getCurrentUser } from '@/lib/auth';
import { isFilmWatched } from '@/lib/services/film';
import { loadMyReview } from '@/lib/services/reviews';

/**
 * What the signed-in member has done with one film: watched it, and their own
 * review.
 *
 * The film page is cached for everyone, so it cannot say either on the server;
 * the browser asks here (`useFilmViewer`). `private, no-store` keeps one
 * member's answer out of a shared cache.
 *
 * 🔴 A collided account (D25) gets the signed-out body, as in `/api/me`.
 */
export async function GET(
  _request: Request,
  ctx: RouteContext<'/api/films/[tmdbId]/mine'>,
): Promise<Response> {
  const { tmdbId } = await ctx.params;
  // The same rule the actions apply. Refused before the session or the
  // database is touched: nothing real has an id that is not digits.
  if (!/^\d{1,20}$/.test(tmdbId)) {
    return Response.json(
      { isSignedIn: false, watched: false, review: null },
      { headers: { 'Cache-Control': 'private, no-store' } },
    );
  }
  const user = await getCurrentUser().catch((error) => {
    if (error instanceof AccountLinkError) return null;
    throw error;
  });

  const [watched, review] = await Promise.all([
    isFilmWatched(tmdbId, user?.id ?? null),
    loadMyReview(tmdbId, user?.id ?? null),
  ]);

  return Response.json(
    { isSignedIn: user != null, watched, review },
    { headers: { 'Cache-Control': 'private, no-store' } },
  );
}
