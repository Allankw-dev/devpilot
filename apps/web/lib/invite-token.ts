/**
 * The secret from an invitation link (`/invite#<secret>`). It travels after `#`, so no server
 * ever logs it. It is kept in this browser for a day so it survives signing in or signing up,
 * including confirming an email address in a new tab, and is removed once used.
 */

const KEY = "devpilot-invite";
const KEEP_MS = 24 * 60 * 60 * 1000;
const SHAPE = /^[A-Za-z0-9_-]{20,128}$/;

export function tokenFromHash(hash: string): string | null {
  const value = hash.startsWith("#") ? hash.slice(1) : hash;
  return SHAPE.test(value) ? value : null;
}

export function saveInviteToken(token: string, now = Date.now()): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify({ token, at: now }));
  } catch {
    // storage blocked (private mode): the link still works if opened again after signing in
  }
}

export function loadInviteToken(now = Date.now()): string | null {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw) as { token?: unknown; at?: unknown };
    const fresh = typeof saved.at === "number" && now - saved.at < KEEP_MS;
    if (fresh && typeof saved.token === "string" && SHAPE.test(saved.token)) return saved.token;
    window.localStorage.removeItem(KEY);
    return null;
  } catch {
    return null;
  }
}

export function clearInviteToken(): void {
  try {
    window.localStorage.removeItem(KEY);
  } catch {
    // nothing to clear
  }
}
