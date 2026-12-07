import { act, renderHook, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const pathname = vi.hoisted(() => ({ current: '/' }));
vi.mock('next/navigation', () => ({ usePathname: () => pathname.current }));

import { useViewer } from './useViewer';
import { CLERK_LATE, WhenClerkReady } from './whenClerkReady';

const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);

function writeCookie(value: string) {
  // biome-ignore lint/suspicious/noDocumentCookie: the hook reads `document.cookie`, so the test has to write it; the Cookie Store API is absent in jsdom.
  document.cookie = value;
}

function clearCookies() {
  for (const part of document.cookie.split(';')) {
    const name = part.split('=')[0]?.trim();
    if (name) writeCookie(`${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`);
  }
}

afterEach(() => {
  pathname.current = '/';
  clearCookies();
  fetchMock.mockReset();
});

describe('useViewer', () => {
  it('is signed out on the first render, and never fetches, without a session hint', async () => {
    const { result } = renderHook(() => useViewer());

    expect(result.current.status).toBe('signed-out');
    await Promise.resolve();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('is loading on the first render with a hint, then signed in once /api/me answers', async () => {
    writeCookie('__client_uat=1; path=/');
    fetchMock.mockResolvedValue(
      Response.json({
        isSignedIn: true,
        isAdmin: true,
        notifications: [{ id: 1, message: 'hi', icon: null, link: null, read: false }],
        unreadCount: 1,
      }),
    );

    const { result } = renderHook(() => useViewer());

    expect(result.current.status).toBe('loading');
    await waitFor(() => expect(result.current.status).toBe('signed-in'));
    expect(result.current.isAdmin).toBe(true);
    expect(result.current.unreadCount).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/me');
  });

  it('falls back to signed out when the hint was stale', async () => {
    writeCookie('__client_uat=1; path=/');
    fetchMock.mockResolvedValue(
      Response.json({
        isSignedIn: false,
        isAdmin: false,
        notifications: [],
        unreadCount: 0,
      }),
    );

    const { result } = renderHook(() => useViewer());

    await waitFor(() => expect(result.current.status).toBe('signed-out'));
  });

  const signedInResponse = () =>
    Response.json({
      isSignedIn: true,
      isAdmin: false,
      notifications: [],
      unreadCount: 0,
    });

  it('notices the hint going away on the next route change, with no request', async () => {
    writeCookie('__client_uat=1; path=/');
    fetchMock.mockImplementation(async () => signedInResponse());
    const { result, rerender } = renderHook(() => useViewer());
    await waitFor(() => expect(result.current.status).toBe('signed-in'));

    clearCookies();
    pathname.current = '/next';
    rerender();

    await waitFor(() => expect(result.current.status).toBe('signed-out'));
    expect(result.current.unreadCount).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('notices a hint appearing on the next route change, and asks once', async () => {
    fetchMock.mockImplementation(async () => signedInResponse());
    const { result, rerender } = renderHook(() => useViewer());
    expect(result.current.status).toBe('signed-out');

    writeCookie('__client_uat=1; path=/');
    pathname.current = '/next';
    rerender();
    await waitFor(() => expect(result.current.status).toBe('signed-in'));

    pathname.current = '/again';
    rerender();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('refresh re-reads the hint without a navigation', async () => {
    writeCookie('__client_uat=1; path=/');
    fetchMock.mockImplementation(async () => signedInResponse());
    const { result } = renderHook(() => useViewer());
    await waitFor(() => expect(result.current.status).toBe('signed-in'));

    clearCookies();
    await act(async () => result.current.refresh());

    await waitFor(() => expect(result.current.status).toBe('signed-out'));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('retries a failed request once, settles signed out, and tries again on the next route change', async () => {
    writeCookie('__client_uat=1; path=/');
    fetchMock.mockRejectedValue(new Error('offline'));
    const { result, rerender } = renderHook(() => useViewer());

    await waitFor(() => expect(result.current.status).toBe('signed-out'));
    expect(fetchMock).toHaveBeenCalledTimes(2);

    fetchMock.mockImplementation(async () => signedInResponse());
    pathname.current = '/next';
    rerender();
    await waitFor(() => expect(result.current.status).toBe('signed-in'));
  });

  it('shows the signed-out controls, by clearing the pre-paint hide, for a dead session', async () => {
    writeCookie('__client_uat=1; path=/');
    document.documentElement.setAttribute('data-session-hint', '');
    fetchMock.mockImplementation(async () =>
      Response.json({
        isSignedIn: false,
        isAdmin: false,
        notifications: [],
        unreadCount: 0,
      }),
    );
    const { result } = renderHook(() => useViewer());
    // Still hidden while we do not know.
    expect(document.documentElement.hasAttribute('data-session-hint')).toBe(true);

    await waitFor(() => expect(result.current.status).toBe('signed-out'));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(document.documentElement.hasAttribute('data-session-hint')).toBe(false);
  });

  describe('an expired token the page never refreshed', () => {
    const signedOut = () =>
      Response.json({
        isSignedIn: false,
        isAdmin: false,
        notifications: [],
        unreadCount: 0,
      });
    function gate() {
      let open = () => {};
      const ready = new Promise<void>((resolve) => (open = resolve));
      const wrapper = ({ children }: { children: ReactNode }) =>
        createElement(WhenClerkReady, { value: () => ready }, children);
      return { open, wrapper };
    }

    it('waits for Clerk, asks once more, and is then signed in', async () => {
      writeCookie('__client_uat=1; path=/');
      fetchMock.mockResolvedValueOnce(signedOut());
      fetchMock.mockResolvedValueOnce(signedInResponse());
      const { open, wrapper } = gate();
      const { result } = renderHook(() => useViewer(), { wrapper });

      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
      await act(async () => {
        await new Promise((r) => setTimeout(r, 20));
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(result.current.status).toBe('loading');

      await act(async () => open());
      await waitFor(() => expect(result.current.status).toBe('signed-in'));
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('asks again, and ends signed in, when Clerk loads after the wait gave up', async () => {
      writeCookie('__client_uat=1; path=/');
      fetchMock.mockResolvedValueOnce(signedOut());
      fetchMock.mockResolvedValueOnce(signedOut());
      fetchMock.mockImplementation(async () => signedInResponse());
      // whenReady resolving at once is what the provider does on give-up.
      const wrapper = ({ children }: { children: ReactNode }) =>
        createElement(WhenClerkReady, { value: () => Promise.resolve() }, children);
      const { result } = renderHook(() => useViewer(), { wrapper });
      await waitFor(() => expect(result.current.status).toBe('signed-out'));
      expect(fetchMock).toHaveBeenCalledTimes(2);

      await act(async () => {
        window.dispatchEvent(new Event(CLERK_LATE));
      });
      await waitFor(() => expect(result.current.status).toBe('signed-in'));
      expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it('makes no request at all without a hint, even once Clerk is ready', async () => {
      const { open, wrapper } = gate();
      renderHook(() => useViewer(), { wrapper });
      await act(async () => open());
      await act(async () => {
        await new Promise((r) => setTimeout(r, 20));
      });
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('settles signed out, with no third request, when the second answer agrees', async () => {
      writeCookie('__client_uat=1; path=/');
      fetchMock.mockImplementation(async () => signedOut());
      const { open, wrapper } = gate();
      const { result } = renderHook(() => useViewer(), { wrapper });
      await act(async () => open());

      await waitFor(() => expect(result.current.status).toBe('signed-out'));
      await act(async () => {
        await new Promise((r) => setTimeout(r, 20));
      });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
  });
});
