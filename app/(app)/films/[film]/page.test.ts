// @vitest-environment node

import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { resolveSpecifier, valueSpecifiers } from '@/test/import-graph.mts';

/**
 * The film page is cached on the CDN and served to everyone, so its server HTML
 * must carry nothing personal: who watched or reviewed what comes from the
 * browser (`useFilmViewer`, `/api/films/[tmdbId]/mine`). The byte-equality
 * check in `e2e/films.spec.ts` proves it but needs TMDB and a seeded film, so
 * CI cannot run it; this walks the import graph instead.
 *
 * From the page and every layout above it, follow first-party value imports
 * (static and `import()`), and fail if `lib/auth`, `lib/test-auth` or
 * `next/headers` is reachable. The walk stops at `'use client'` files (they do
 * not run in the server render) and `'use server'` files (actions run on POST
 * only, and legitimately call `requireUser`).
 */
const root = resolve(__dirname, '../../../..');
const START = [
  'app/(app)/films/[film]/page.tsx',
  'app/(app)/layout.tsx',
  // Rendered for `notFound()` on a film URL, and that output is CDN-cached too.
  'app/(app)/not-found.tsx',
  'app/layout.tsx',
].map((file) => join(root, file));

const FORBIDDEN_FILES = ['lib/auth.ts', 'lib/test-auth.ts'].map((file) =>
  join(root, file),
);
const FORBIDDEN_SPECIFIERS = ['next/headers'];

const DIRECTIVE =
  /^\s*(?:(?:\/\*[\s\S]*?\*\/|\/\/[^\n]*)\s*)*['"]use (?:client|server)['"]/;

/** Every forbidden thing reachable on the server render, with the path to it. */
function violations(starts: string[]): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  const queue = starts.map((file) => ({ file, via: [file.replace(`${root}/`, '')] }));
  while (queue.length > 0) {
    const { file, via } = queue.pop() as (typeof queue)[number];
    if (seen.has(file)) continue;
    seen.add(file);
    if (DIRECTIVE.test(readFileSync(file, 'utf8'))) continue;

    for (const specifier of valueSpecifiers(file)) {
      const resolved = resolveSpecifier(root, specifier, file);
      const next = [...via, specifier];
      if (FORBIDDEN_SPECIFIERS.includes(specifier)) found.push(next.join(' -> '));
      else if (resolved && FORBIDDEN_FILES.includes(resolved))
        found.push(next.join(' -> '));
      else if (resolved) queue.push({ file: resolved, via: next });
    }
  }
  return found;
}

describe('the film page', () => {
  it('reaches no session on the server render', () => {
    expect(violations(START)).toEqual([]);
  });

  it('walks the whole graph, not just the page (guard the guard)', () => {
    // `loadFilmPage` lives two hops below the page; if the walk could not see it
    // the check above would pass for the wrong reason.
    const seen = new Set<string>();
    const queue = [START[0] as string];
    while (queue.length > 0) {
      const file = queue.pop() as string;
      if (seen.has(file) || DIRECTIVE.test(readFileSync(file, 'utf8'))) continue;
      seen.add(file);
      for (const specifier of valueSpecifiers(file)) {
        const resolved = resolveSpecifier(root, specifier, file);
        if (resolved) queue.push(resolved);
      }
    }
    expect(seen.has(join(root, 'lib/services/film.ts'))).toBe(true);
    expect(seen.size).toBeGreaterThan(8);
  });

  it('is rendered per request, not prerendered', () => {
    expect(readFileSync(START[0] as string, 'utf8')).toContain(
      "export const dynamic = 'force-dynamic'",
    );
  });
});
