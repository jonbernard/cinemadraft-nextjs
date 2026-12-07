// @vitest-environment node

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { canonical } from '@/lib/seo';
import sitemap from './sitemap';

describe('sitemap', () => {
  it('is the homepage and nothing else', () => {
    expect(sitemap()).toEqual([{ url: canonical('/') }]);
  });

  it('reads no database, repository or service', () => {
    const source = readFileSync(join(__dirname, 'sitemap.ts'), 'utf8');
    expect(source).not.toMatch(/lib\/(db|repositories|services)/);
  });
});
