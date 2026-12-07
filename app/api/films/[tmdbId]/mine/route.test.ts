// @vitest-environment node

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

const getCurrentUser = vi.hoisted(() => vi.fn());
vi.mock('@/lib/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/auth')>();
  return { ...actual, getCurrentUser };
});

import { AccountLinkError } from '@/lib/auth';
import { db } from '@/lib/db';

import { GET } from './route';

const TAG = 'task9-mine';
const TMDB_ID = '9990909';
const REVIEW = `${TAG} a review only its writer may read`;
const SIGNED_OUT = { isSignedIn: false, watched: false, review: null };

const ctx = (tmdbId: string) => ({ params: Promise.resolve({ tmdbId }) });
const call = (tmdbId = TMDB_ID) =>
  GET(
    new Request(['http://localhost/api/films', tmdbId, 'mine'].join('/')) as never,
    ctx(tmdbId),
  );

let userId = 0;

async function cleanup() {
  const movies = await db.movie.findMany({ where: { tmdbId: TMDB_ID } });
  const ids = movies.map((movie) => movie.id);
  await db.review.deleteMany({ where: { movieId: { in: ids } } });
  await db.watchlist.deleteMany({ where: { movieId: { in: ids } } });
  await db.movie.deleteMany({ where: { tmdbId: TMDB_ID } });
  await db.user.deleteMany({ where: { email: `${TAG}@example.test` } });
}

beforeAll(async () => {
  await cleanup();
  const now = new Date();
  const user = await db.user.create({
    data: {
      uuid: crypto.randomUUID(),
      email: `${TAG}@example.test`,
      provider: 'e2e',
      role: 'user',
      createdAt: now,
      updatedAt: now,
    },
  });
  userId = Number(user.id);
  const movie = await db.movie.create({
    data: {
      title: `${TAG} film`,
      sortTitle: `${TAG} film`,
      tmdbId: TMDB_ID,
      createdAt: now,
      updatedAt: now,
    },
  });
  await db.watchlist.create({
    data: { userId: user.id, movieId: movie.id, createdAt: now, updatedAt: now },
  });
  await db.review.create({
    data: {
      userId: user.id,
      movieId: movie.id,
      rating: 4,
      review: REVIEW,
      createdAt: now,
      updatedAt: now,
    },
  });
});
afterEach(() => getCurrentUser.mockReset());
afterAll(async () => {
  await cleanup();
  await db.$disconnect();
});

describe('GET /api/films/[tmdbId]/mine', () => {
  it('answers signed out for nobody, and never lets a shared cache keep it', async () => {
    getCurrentUser.mockResolvedValue(null);

    const response = await call();

    expect(await response.json()).toEqual(SIGNED_OUT);
    expect(response.headers.get('cache-control')).toContain('no-store');
  });

  it('refuses an id that is not a TMDB id before reading the session', async () => {
    for (const bad of ['abc', '1; drop', '1'.repeat(21), '']) {
      const response = await call(bad);
      expect(await response.json()).toEqual(SIGNED_OUT);
      expect(response.headers.get('cache-control')).toContain('no-store');
    }
    expect(getCurrentUser).not.toHaveBeenCalled();
  });

  it('answers signed out for a collided account instead of throwing', async () => {
    getCurrentUser.mockRejectedValue(new AccountLinkError('clerk_collided'));

    expect(await (await call()).json()).toEqual(SIGNED_OUT);
  });

  it('returns whether the member watched the film and their own review', async () => {
    getCurrentUser.mockResolvedValue({ id: userId });

    const response = await call();
    const body = await response.json();

    expect(body.isSignedIn).toBe(true);
    expect(body.watched).toBe(true);
    expect(body.review.review).toBe(REVIEW);
    expect(response.headers.get('cache-control')).toContain('no-store');
  });

  it('answers not-watched and no review for a film the member has no row for', async () => {
    getCurrentUser.mockResolvedValue({ id: userId });

    expect(await (await call('9990910')).json()).toEqual({
      isSignedIn: true,
      watched: false,
      review: null,
    });
  });
});
