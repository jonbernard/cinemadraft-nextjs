import { describe, expect, it } from 'vitest';

import { hasSessionHint, sessionHintScript } from './session-hint';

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
    ['__session_x7=eyJ', true],
    ['__session_x7=', false],
    ['__client_uat_x7=1733500000', true],
    ['__client_uat_x7=0', false],
  ])('%j -> %s', (cookie, expected) => {
    expect(hasSessionHint(cookie)).toBe(expected);
  });
});

describe('sessionHintScript', () => {
  // Run as the browser would, not just read as text: a script that parses but
  // does not set the attribute would let the first paint flash for members.
  const run = (cookie: string) => {
    const attrs: Record<string, string> = {};
    new Function('document', sessionHintScript)({
      cookie,
      documentElement: { setAttribute: (k: string, v: string) => (attrs[k] = v) },
    });
    return attrs;
  };

  it('stamps <html> when the cookie says there is a session', () => {
    expect(run('__client_uat=1733500000')).toEqual({ 'data-session-hint': '' });
  });

  it('leaves <html> alone when it does not', () => {
    expect(run('__client_uat=0')).toEqual({});
  });
});
