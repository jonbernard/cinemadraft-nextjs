import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

/**
 * A static read of first-party imports, shared by `vitest.config.mts` (which
 * test files can reach the Prisma client) and the film page's no-session guard.
 * Regexes, not a parser: good enough for this codebase, and cheap.
 */
const IMPORT =
  /\bfrom\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]|\bimport\s*['"]([^'"]+)['"]/g;
// One statement only: the body cannot run past a `;`, a quote, or the next
// `import`/`export` keyword (types written without a `;`), so an
// `export type Foo = {…}` cannot swallow a later `export … from`.
// `import type X = require(...)` has no `from`, so it never matches.
const TYPE_ONLY =
  /\b(?:import|export)\s+type\b(?:(?!\b(?:import|export)\b)[^;'"])*?\bfrom\s*['"][^'"]+['"]\s*;?/g;

/** First-party specifiers only — a bare package name can never reach `lib/db`. */
export function resolveSpecifier(
  root: string,
  specifier: string,
  from: string,
): string | null {
  let base: string;
  if (specifier.startsWith('@/')) base = resolve(root, specifier.slice(2));
  else if (specifier.startsWith('.')) base = resolve(dirname(from), specifier);
  else return null;

  const extensions = [
    '',
    '.ts',
    '.tsx',
    '.mts',
    '.mjs',
    '.js',
    '/index.ts',
    '/index.tsx',
  ];
  for (const extension of extensions) {
    const candidate = base + extension;
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

/**
 * Every specifier the file loads at run time, as written: static imports, bare
 * `import 'x'` and `import('…')`. `import type` is erased before the module runs, so it is left out.
 */
export function valueSpecifiers(file: string): string[] {
  // Cut the erased statements out, then scan what is left: keying by specifier
  // would let `import type {X} from 'm'` hide `import {y} from 'm'`.
  const source = readFileSync(file, 'utf8').replace(TYPE_ONLY, '');
  return [...source.matchAll(IMPORT)].map(
    (match) => (match[1] ?? match[2] ?? match[3]) as string,
  );
}

/** The first-party files `valueSpecifiers` resolves to. */
export function valueImports(root: string, file: string): string[] {
  return valueSpecifiers(file).flatMap((specifier) => {
    const resolved = resolveSpecifier(root, specifier, file);
    return resolved ? [resolved] : [];
  });
}
