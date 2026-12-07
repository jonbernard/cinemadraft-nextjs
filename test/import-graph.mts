import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

/**
 * A static read of first-party imports, shared by `vitest.config.mts` (which
 * test files can reach the Prisma client) and the film page's no-session guard.
 * Regexes, not a parser: good enough for this codebase, and cheap.
 */
const IMPORT =
  /\bfrom\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]|\bimport\s*['"]([^'"]+)['"]/g;
const TYPE_ONLY = /\b(?:import|export)\s+type\s[\s\S]*?from\s*['"]([^'"]+)['"]/g;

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
  const source = readFileSync(file, 'utf8');
  const typeOnly = new Set([...source.matchAll(TYPE_ONLY)].map((m) => m[1]));
  const out: string[] = [];
  for (const match of source.matchAll(IMPORT)) {
    const specifier = (match[1] ?? match[2] ?? match[3]) as string;
    if (!typeOnly.has(specifier)) out.push(specifier);
  }
  return out;
}

/** The first-party files `valueSpecifiers` resolves to. */
export function valueImports(root: string, file: string): string[] {
  return valueSpecifiers(file).flatMap((specifier) => {
    const resolved = resolveSpecifier(root, specifier, file);
    return resolved ? [resolved] : [];
  });
}
