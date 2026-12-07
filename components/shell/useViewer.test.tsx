import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useViewer } from './useViewer';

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

  it('refresh asks /api/me again', async () => {
    writeCookie('__client_uat=1; path=/');
    fetchMock.mockImplementation(async () =>
      Response.json({
        isSignedIn: true,
        isAdmin: false,
        notifications: [],
        unreadCount: 0,
      }),
    );

    const { result } = renderHook(() => useViewer());
    await waitFor(() => expect(result.current.status).toBe('signed-in'));
    await result.current.refresh();

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
