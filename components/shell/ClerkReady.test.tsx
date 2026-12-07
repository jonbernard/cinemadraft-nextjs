import { act, render } from '@testing-library/react';
import { useContext } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({
  current: { isLoaded: false, getToken: vi.fn() } as {
    isLoaded: boolean;
    getToken: ReturnType<typeof vi.fn>;
  },
}));
vi.mock('@clerk/nextjs', () => ({ useAuth: () => auth.current }));

import { ClerkReadyProvider, GIVE_UP_MS } from './ClerkReady';
import { CLERK_LATE, WhenClerkReady } from './whenClerkReady';

let whenReady: () => Promise<void>;
// biome-ignore lint/style/useComponentExportOnlyModules: a fixture for this file only; Fast Refresh does not run tests
function Probe() {
  whenReady = useContext(WhenClerkReady);
  return null;
}
// A fresh element each time: re-rendering the same one would bail out.
const ui = () => (
  <ClerkReadyProvider>
    <Probe />
  </ClerkReadyProvider>
);

/** Has the promise settled? Flushes microtasks only. */
async function settled(p: Promise<void>) {
  let done = false;
  void p.then(() => {
    done = true;
  });
  await act(async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  });
  return done;
}

beforeEach(() => {
  vi.useFakeTimers();
  auth.current = { isLoaded: false, getToken: vi.fn().mockResolvedValue('t') };
});
afterEach(() => vi.useRealTimers());

describe('ClerkReadyProvider', () => {
  it('is not ready while Clerk has not loaded', async () => {
    render(ui());
    expect(await settled(whenReady())).toBe(false);
    expect(auth.current.getToken).not.toHaveBeenCalled();
  });

  it('is ready once Clerk has loaded and getToken has resolved, not before', async () => {
    let resolveToken = (_: string) => {};
    auth.current.getToken.mockReturnValue(new Promise<string>((r) => (resolveToken = r)));
    const { rerender } = render(ui());
    auth.current = { ...auth.current, isLoaded: true };
    rerender(ui());

    expect(await settled(whenReady())).toBe(false);
    expect(auth.current.getToken).toHaveBeenCalledTimes(1);
    resolveToken('fresh');
    expect(await settled(whenReady())).toBe(true);
  });

  it('opens even when getToken rejects', async () => {
    auth.current = {
      isLoaded: true,
      getToken: vi.fn().mockRejectedValue(new Error('x')),
    };
    render(ui());
    expect(await settled(whenReady())).toBe(true);
  });

  it('gives up after the timeout, then announces a late load', async () => {
    const late = vi.fn();
    window.addEventListener(CLERK_LATE, late);
    const { rerender } = render(ui());
    const p = whenReady();
    expect(await settled(p)).toBe(false);

    await act(async () => {
      vi.advanceTimersByTime(GIVE_UP_MS);
    });
    expect(await settled(p)).toBe(true);
    expect(late).not.toHaveBeenCalled();

    auth.current = { ...auth.current, isLoaded: true };
    rerender(ui());
    await settled(Promise.resolve());
    expect(late).toHaveBeenCalledTimes(1);
    window.removeEventListener(CLERK_LATE, late);
  });
});
