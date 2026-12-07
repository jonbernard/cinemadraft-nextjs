// @vitest-environment node

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

/**
 * Film pages are cached on the CDN, so the shared layout must not read the
 * session: who is signed in comes from the browser (`useViewer`, `/api/me`).
 * Reading the file rather than mocking it is the point: any import of auth,
 * or of the notification repository, is what would make every page dynamic.
 */
describe('AppLayout', () => {
  const source = readFileSync(join(__dirname, 'layout.tsx'), 'utf8');
  const imports = source.match(/^import .*$/gm) ?? [];

  it('reads no session and no notifications', () => {
    expect(imports.some((line) => line.includes('@/lib/auth'))).toBe(false);
    expect(
      imports.some((line) => line.includes('@/lib/repositories/notifications')),
    ).toBe(false);
  });

  it('still wraps its children in the shell', () => {
    expect(imports.some((line) => line.includes('@/components/shell/AppShell'))).toBe(
      true,
    );
  });
});
