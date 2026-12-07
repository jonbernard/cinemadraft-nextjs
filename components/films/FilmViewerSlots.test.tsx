import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ usePathname: () => '/films/x-1' }));
const setWatched = vi.hoisted(() => vi.fn());
const saveReview = vi.hoisted(() => vi.fn());
const deleteReview = vi.hoisted(() => vi.fn());
vi.mock('@/actions/watchlist/set-watched', () => ({ setWatched }));
vi.mock('@/actions/reviews/save-review', () => ({ saveReview }));
vi.mock('@/actions/reviews/delete-review', () => ({ deleteReview }));

import { SESSION_CHANGED } from '@/components/shell/useViewer';
import { CLERK_LATE, WhenClerkReady } from '@/components/shell/whenClerkReady';

import { FilmReviewSlot, FilmWatchedSlot } from './FilmViewerSlots';
import { resetFilmViewer } from './useFilmViewer';

const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);

function writeCookie(value: string) {
  // biome-ignore lint/suspicious/noDocumentCookie: the hook reads `document.cookie`; the Cookie Store API is absent in jsdom.
  document.cookie = value;
}

const mine = (body: object) =>
  fetchMock.mockResolvedValue({ ok: true, json: async () => body });

afterEach(() => {
  writeCookie('__client_uat=0; path=/');
  resetFilmViewer();
  fetchMock.mockReset();
  setWatched.mockReset();
  saveReview.mockReset();
  deleteReview.mockReset();
});

function both(tmdbId = '1') {
  return (
    <>
      <FilmWatchedSlot tmdbId={tmdbId} title="Sinners" />
      <FilmReviewSlot tmdbId={tmdbId} title="Sinners" />
    </>
  );
}

describe('the film viewer slots', () => {
  it('render nothing and fetch nothing without a session hint', async () => {
    const { container } = render(both());
    await Promise.resolve();

    expect(container).toBeEmptyDOMElement();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('two slots on one page make one request', async () => {
    writeCookie('__client_uat=1; path=/');
    mine({ isSignedIn: true, watched: false, review: null });

    render(both());
    await screen.findByRole('button', { name: /Mark as watched: Sinners/ });
    await screen.findByText('Your review');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/films/1/mine');
  });

  it('ask again after every slot has unmounted, so a change made elsewhere shows', async () => {
    writeCookie('__client_uat=1; path=/');
    mine({ isSignedIn: true, watched: false, review: null });

    const first = render(both());
    expect(await screen.findByTestId('watched-toggle-1')).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    first.unmount();

    // Marked watched on another page (Browse, Watchlist) while away.
    mine({ isSignedIn: true, watched: true, review: null });
    render(both());

    await waitFor(() =>
      expect(screen.getByTestId('watched-toggle-1')).toHaveAttribute(
        'aria-pressed',
        'true',
      ),
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('retries a failed request once', async () => {
    writeCookie('__client_uat=1; path=/');
    fetchMock
      .mockResolvedValueOnce({ ok: false, json: async () => ({}) })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ isSignedIn: true, watched: true, review: null }),
      });

    render(both());

    expect(await screen.findByTestId('watched-toggle-1')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('hold the review slot open while loading, and nothing on the server render', async () => {
    writeCookie('__client_uat=1; path=/');
    let answer: (value: unknown) => void = () => {};
    fetchMock.mockReturnValue(new Promise((resolve) => (answer = resolve)));

    const { container } = render(<FilmReviewSlot tmdbId="1" title="Sinners" />);
    expect(await screen.findByTestId('film-review-placeholder')).toBeInTheDocument();

    await act(async () => {
      answer({
        ok: true,
        json: async () => ({ isSignedIn: false, watched: false, review: null }),
      });
    });
    expect(container).toBeEmptyDOMElement();
  });

  it('render nothing when the server says signed out', async () => {
    writeCookie('__client_uat=1; path=/');
    mine({ isSignedIn: false, watched: false, review: null });

    const { container } = render(both());
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await act(async () => {});

    expect(container).toBeEmptyDOMElement();
  });

  it('show the stored state, and the new state after an action, without a reload', async () => {
    writeCookie('__client_uat=1; path=/');
    mine({
      isSignedIn: true,
      watched: true,
      review: { rating: 4, review: 'Old words.', updatedAt: '2026-08-14T00:00:00Z' },
    });
    setWatched.mockResolvedValue({ ok: true, data: { watched: false } });
    deleteReview.mockResolvedValue({ ok: true, data: null });

    render(both());
    const toggle = await screen.findByTestId('watched-toggle-1');
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(await screen.findByText('Old words.', { selector: 'p' })).toBeInTheDocument();

    await userEvent.click(toggle);
    await waitFor(() => expect(toggle).toHaveAttribute('aria-pressed', 'false'));
    // The shared answer moved too, not only the button's own state.
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByText('Edit your review'));
    await userEvent.click(screen.getByRole('button', { name: /remove/i }));
    await waitFor(() =>
      expect(screen.queryByText('Old words.', { selector: 'p' })).not.toBeInTheDocument(),
    );
    expect(screen.getByText('Write a review')).toBeInTheDocument();
  });

  it('disappear when the session ends, and forget the answer', async () => {
    writeCookie('__client_uat=1; path=/');
    mine({ isSignedIn: true, watched: false, review: null });

    const { container } = render(both());
    await screen.findByTestId('watched-toggle-1');

    writeCookie('__client_uat=0; path=/');
    act(() => {
      window.dispatchEvent(new Event(SESSION_CHANGED));
    });
    expect(container).toBeEmptyDOMElement();

    // Signing in again asks again rather than reusing the previous member's answer.
    writeCookie('__client_uat=1; path=/');
    act(() => {
      window.dispatchEvent(new Event(SESSION_CHANGED));
    });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  });

  it('wait for Clerk and ask once more when the first answer is signed out', async () => {
    writeCookie('__client_uat=1; path=/');
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ isSignedIn: false, watched: false, review: null }),
    });
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ isSignedIn: true, watched: true, review: null }),
    });
    let open = () => {};
    const ready = new Promise<void>((resolve) => (open = resolve));
    render(<WhenClerkReady value={() => ready}>{both()}</WhenClerkReady>);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await act(async () => open());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole('button', { name: /watched/i })).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('ask again, and show the member, when Clerk loads after the wait gave up', async () => {
    writeCookie('__client_uat=1; path=/');
    let calls = 0;
    fetchMock.mockImplementation(async () => ({
      ok: true,
      json: async () => ({ isSignedIn: ++calls > 2, watched: true, review: null }),
    }));
    render(<WhenClerkReady value={() => Promise.resolve()}>{both()}</WhenClerkReady>);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(screen.queryByTestId('watched-toggle-1')).toBeNull();

    await act(async () => {
      window.dispatchEvent(new Event(CLERK_LATE));
    });
    expect(await screen.findByTestId('watched-toggle-1')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
