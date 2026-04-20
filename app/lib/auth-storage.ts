// Per-surface token storage. Keeps admin / user tokens isolated so opening
// the platform backend on the same browser as the LIFF app doesn't leak
// credentials across surfaces.

export type AuthScope = "platform" | "agent" | "user";

const KEY_PREFIX = "win369.token.";

function key(scope: AuthScope): string {
  return KEY_PREFIX + scope;
}

export function getToken(scope: AuthScope): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(key(scope));
  } catch {
    return null;
  }
}

export function setToken(scope: AuthScope, token: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key(scope), token);
  } catch {
    // localStorage unavailable (Safari private mode, etc.) — silently ignore.
  }
}

export function clearToken(scope: AuthScope): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(key(scope));
  } catch {
    // ignore
  }
}
