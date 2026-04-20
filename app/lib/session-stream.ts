// Thin EventSource wrapper for the SSE kick-notification streams.
//
// The three AuthContexts all follow the same pattern: when the auth state
// goes live, open an SSE connection to the scope-specific /session/stream
// endpoint; on "kicked" re-probe the authoritative /me endpoint to decide
// what to do (show DisabledUserModal for LIFF, bounce to login page for
// admins). EventSource auto-reconnects on transient errors, so we don't
// need retry logic here.
//
// The "concurrent_login" event is a separate, presence-only signal fired
// by the backend when the SAME principal logs in again (potentially in a
// different browser). Callers should NOT re-probe /me on this event — the
// server-side account state is still "enabled", so /me would succeed and
// mask the kick. Instead, clear local auth and route back to login.
//
// Returns a close fn so React effects can detach cleanly.

export type SessionStreamHandler = () => void;

export type SessionStreamHandlers = {
  onKicked?: SessionStreamHandler;
  onConcurrentLogin?: SessionStreamHandler;
};

// Accepts either a bare fn (legacy: onKicked only) or a handlers map so
// callers can opt into the "concurrent_login" event without editing the
// other two AuthContexts.
export function openSessionStream(
  path: string,
  handlers: SessionStreamHandler | SessionStreamHandlers,
): () => void {
  if (typeof window === "undefined") return () => {};
  const normalized: SessionStreamHandlers =
    typeof handlers === "function" ? { onKicked: handlers } : handlers;

  // Always relative to the current origin — next.config.ts rewrites
  // /api/v1/* onto the Go backend so the browser sees a first-party URL,
  // which matters here because EventSource inherits the origin's cookies.
  const es = new EventSource(path, { withCredentials: true });
  if (normalized.onKicked) {
    es.addEventListener("kicked", () => {
      normalized.onKicked?.();
    });
  }
  if (normalized.onConcurrentLogin) {
    es.addEventListener("concurrent_login", () => {
      normalized.onConcurrentLogin?.();
    });
  }
  es.addEventListener("error", () => {
    // EventSource reconnects automatically for transient failures. Persistent
    // 4xx terminates the stream; the AuthContext's existing visibility /
    // pathname re-probe of /me will still catch the eventual state change.
  });
  return () => es.close();
}
