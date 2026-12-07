import { describe, expect, it } from 'vitest';

import { hasSessionHint } from './session-hint';

describe('hasSessionHint', () => {
  it.each([
    ['', false],
    ['__client_uat=0', false],
    ['__client_uat=1733500000', true],
    ['__session=eyJ', true],
    ['__session=', false],
    ['__cinemadraft_test_hint=1', true],
    ['a=b; __client_uat=1733500000; c=d', true],
    ['not__session=eyJ', false],
  ])('%j -> %s', (cookie, expected) => {
    expect(hasSessionHint(cookie)).toBe(expected);
  });
});
