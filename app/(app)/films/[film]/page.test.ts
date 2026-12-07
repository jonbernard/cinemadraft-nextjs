// @vitest-environment node

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

/**
 * The film page is cached on the CDN and served to everyone, so its server HTML
 * must carry nothing personal: who watched or reviewed what comes from the
 * browser (`useFilmViewer`, `/api/films/[tmdbId]/mine`). The byte-equality
 * check in `e2e/films.spec.ts` proves it but needs TMDB and a seeded film, so
 * CI cannot run it; this reads the source instead.
 *
 * Reading files rather than mocking is the point: a session read anywhere the
 * page renders from, even in a component, would make it per-user.
 */
const SERVER_FILES = [
  'app/(app)/films/[film]/page.tsx',
  'components/films/CreditsPanel.tsx',
  'components/films/FilmFacts.tsx',
  'components/films/RatingChip.tsx',
  'components/films/PosterCarousel.tsx',
  'components/films/TrailerReel.tsx',
  'components/awards/FilmPointsPanel.tsx',
];
const FORBIDDEN_IMPORTS = ['@/lib/auth', 'next/headers', 'test-auth'];
const FORBIDDEN_CALLS = ['getCurrentUser', 'isFilmWatched', 'loadMyReview'];

const root = join(__dirname, '../../../..');
const read = (file: string) => readFileSync(join(root, file), 'utf8');

describe('the film page', () => {
  for (const file of SERVER_FILES) {
    it(`${file} reads no session`, () => {
      const source = read(file);
      const imports = source.match(/^import .*$/gm) ?? [];
      for (const forbidden of FORBIDDEN_IMPORTS) {
        expect(imports.filter((line) => line.includes(forbidden))).toEqual([]);
      }
    });
  }

  it('does not call the personal loaders', () => {
    const source = read(SERVER_FILES[0] as string);
    for (const name of FORBIDDEN_CALLS) {
      expect(source).not.toMatch(new RegExp(`\\b${name}\\b`));
    }
  });

  it('is rendered per request, not prerendered', () => {
    expect(read(SERVER_FILES[0] as string)).toContain(
      "export const dynamic = 'force-dynamic'",
    );
  });
});
