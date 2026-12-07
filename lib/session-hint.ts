/**
 * Does this cookie string say a session might exist?
 *
 * The shell is cached for everyone, so it cannot ask the server who is signed
 * in. This is the browser's cheap guess: Clerk sets `__session` and a nonzero
 * `__client_uat` for a signed-in browser. It only decides whether to ask
 * `/api/me`; the answer there is the truth. `__cinemadraft_test_hint` is the
 * e2e stand-in, since the test session cookie is httpOnly and unreadable here.
 */
export function hasSessionHint(cookie: string): boolean {
  return cookie.split(';').some((part) => {
    const [name, ...rest] = part.trim().split('=');
    const value = rest.join('=');
    if (name === '__session') return value !== '';
    if (name === '__client_uat') return value !== '' && value !== '0';
    return name === '__cinemadraft_test_hint' && value === '1';
  });
}
