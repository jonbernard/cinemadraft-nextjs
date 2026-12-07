/**
 * Does this cookie string say a session might exist?
 *
 * The shell is cached for everyone, so it cannot ask the server who is signed
 * in. This is the browser's cheap guess: Clerk sets `__session` and a nonzero
 * `__client_uat` for a signed-in browser (either may carry a `_<suffix>` when
 * Clerk is configured with one). It only decides whether to ask `/api/me`; the
 * answer there is the truth. `__cinemadraft_test_hint` is the e2e stand-in,
 * since the test session cookie is httpOnly and unreadable here.
 *
 * 🔴 Self-contained on purpose: `sessionHintScript` below is this function's own
 * source, run inline in `<head>` before first paint, so there is one copy of
 * the rules. Nothing outside the function body may be referenced from it.
 */
export function hasSessionHint(cookie: string): boolean {
  return cookie.split(';').some((part) => {
    const [name = '', ...rest] = part.trim().split('=');
    const value = rest.join('=');
    if (/^__session(_.+)?$/.test(name)) return value !== '';
    if (/^__client_uat(_.+)?$/.test(name)) return value !== '' && value !== '0';
    return name === '__cinemadraft_test_hint' && value === '1';
  });
}

/** The attribute the inline script sets on `<html>`, and `globals.css` keys on. */
export const SESSION_HINT_ATTRIBUTE = 'data-session-hint';

/**
 * Runs before first paint, so a browser with a session never paints the
 * signed-out account controls (the same trick as the theme-flash script).
 */
export const sessionHintScript = `(${hasSessionHint.toString()})(document.cookie)&&document.documentElement.setAttribute('${SESSION_HINT_ATTRIBUTE}','')`;
