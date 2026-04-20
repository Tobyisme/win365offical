"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { apiFetch, ApiError } from "@/app/lib/api";
import { clearToken, getToken } from "@/app/lib/auth-storage";
import { openSessionStream } from "@/app/lib/session-stream";
import type { AdminLoginResponse, AdminUser } from "@/app/lib/types";

// Real auth state for the platform super-admin back-office.
// Session lives in HttpOnly cookies (access + refresh) set by the backend.
// apiFetch transparently retries once through the refresh endpoint on 401,
// so a 401 that escapes here means the refresh cookie is also gone/invalid —
// i.e. the user really is logged out. Legacy localStorage bearer tokens are
// upgraded via /auth/exchange for users whose session predates the cookie
// migration (refresh can't help them — they never got a refresh cookie).

type AuthValue = {
  isAuthed: boolean;
  admin: AdminUser | null;
  token: string | null;
  booting: boolean;
  login: (username: string, password: string) => Promise<void>;
  logout: () => void;
};

const AuthContext = createContext<AuthValue | null>(null);

export function PlatformAuthProvider({ children }: { children: React.ReactNode }) {
  const [token, setTokenState] = useState<string | null>(null);
  const [admin, setAdmin] = useState<AdminUser | null>(null);
  const [booting, setBooting] = useState(true);

  useEffect(() => {
    let cancelled = false;

    const bootstrap = async () => {
      // Cookie-first probe. apiFetch handles the access→refresh retry loop
      // internally, so a 401 here is terminal from the cookie side.
      try {
        const me = await apiFetch<AdminUser>("/api/v1/admin/auth/me", {
          silent401: true,
        });
        if (!cancelled) {
          setAdmin(me);
          setBooting(false);
        }
        return;
      } catch (err) {
        if (!(err instanceof ApiError) || err.status !== 401) {
          // Transient failure — stay logged out for this boot but don't
          // nuke anything; the login page will handle it.
          if (!cancelled) setBooting(false);
          return;
        }
      }

      // 401 path: cookie session is gone. Try the one-shot legacy bearer
      // upgrade for pre-migration users.
      const legacy = getToken("platform");
      if (!legacy) {
        if (!cancelled) setBooting(false);
        return;
      }

      try {
        await apiFetch("/api/v1/auth/exchange", {
          method: "POST",
          token: legacy,
        });
        // Exchange succeeded — cookie is now set, drop the Bearer copy so
        // we don't keep two sources of truth.
        clearToken("platform");
        const me = await apiFetch<AdminUser>("/api/v1/admin/auth/me", {
          silent401: true,
        });
        if (!cancelled) {
          setAdmin(me);
          setTokenState(legacy);
        }
      } catch {
        // Legacy token was rejected — clear it and let the login page take over.
        clearToken("platform");
      } finally {
        if (!cancelled) setBooting(false);
      }
    };

    void bootstrap();
    return () => {
      cancelled = true;
    };
  }, []);

  const login = useCallback(async (username: string, password: string) => {
    const res = await apiFetch<AdminLoginResponse>("/api/v1/admin/auth/login", {
      method: "POST",
      body: { username: username.trim(), password },
    });
    // Backend Set-Cookie handles persistence; we still keep the returned
    // Bearer in memory so direct /api/v1/* calls that choose to forward it
    // stay dual-track during the migration. Deliberately NOT calling
    // setToken() — we don't want a second source of truth in localStorage
    // now that cookies are authoritative.
    setTokenState(res.token);
    setAdmin(res.admin);
  }, []);

  const logout = useCallback(() => {
    // Fire-and-forget: UI clears state immediately; backend cookie clear is
    // best-effort. Ignore failures (offline, already expired, etc.).
    void apiFetch("/api/v1/admin/auth/logout", { method: "POST" }).catch(
      () => undefined,
    );
    clearToken("platform");
    setTokenState(null);
    setAdmin(null);
  }, []);

  // Real-time "kicked" stream. When the backend fires pg_notify — admin got
  // disabled / deleted, or their agent line was disabled / purged — the SSE
  // event kicks an immediate /admin/auth/me probe. A 401 there means the
  // RequireAdmin revocation check refused the token, so clear admin state
  // (PlatformShell routes to the login modal when !isAuthed).
  //
  // "concurrent_login" is presence-only: another tab just logged in as this
  // same admin. We MUST NOT re-probe /me — the server still considers the
  // admin enabled, so /me would succeed and defeat the kick. Just drop local
  // auth; clearing `admin` makes ShellInner render AdminLoginModal.
  useEffect(() => {
    if (!admin) return;
    const close = openSessionStream("/api/v1/admin/session/stream", {
      onKicked: () => {
        void (async () => {
          try {
            const me = await apiFetch<AdminUser>("/api/v1/admin/auth/me", {
              silent401: true,
            });
            setAdmin(me);
          } catch (err) {
            if (err instanceof ApiError && err.status === 401) {
              clearToken("platform");
              setTokenState(null);
              setAdmin(null);
            }
          }
        })();
      },
      onConcurrentLogin: () => {
        clearToken("platform");
        setTokenState(null);
        setAdmin(null);
      },
    });
    return close;
  }, [admin]);

  const value = useMemo<AuthValue>(
    () => ({
      // Cookie auth means `token` may be null even when logged in; trust
      // `admin` as the source of truth for authed state.
      isAuthed: Boolean(admin),
      admin,
      token,
      booting,
      login,
      logout,
    }),
    [token, admin, booting, login, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function usePlatformAuth(): AuthValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("usePlatformAuth must be used inside PlatformAuthProvider");
  }
  return ctx;
}
