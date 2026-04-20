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

// Real auth state for the agent-line back-office.
// Session lives in HttpOnly cookies (access + refresh) set by the backend.
// apiFetch transparently retries once through the refresh endpoint on 401,
// so a 401 that escapes here means the refresh cookie is also gone/invalid —
// the user really is logged out. Legacy localStorage bearer tokens are
// upgraded via /auth/exchange for agents whose session predates the cookie
// migration (refresh can't help them — they never got a refresh cookie).
// The agent code is a subdomain identity (not a token) and stays in
// localStorage so we can send X-Agent-Code in local dev where real
// subdomains aren't set up.

const AGENT_CODE_STORAGE_KEY = "win369.agent.code";

type AgentAuthValue = {
  isAuthed: boolean;
  admin: AdminUser | null;
  token: string | null;
  agentCode: string | null;
  booting: boolean;
  login: (agentCode: string, username: string, password: string) => Promise<void>;
  logout: () => void;
};

const AgentAuthContext = createContext<AgentAuthValue | null>(null);

function readAgentCode(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(AGENT_CODE_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeAgentCode(code: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(AGENT_CODE_STORAGE_KEY, code);
  } catch {
    // ignore
  }
}

function clearAgentCode(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(AGENT_CODE_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function AgentAuthProvider({ children }: { children: React.ReactNode }) {
  const [token, setTokenState] = useState<string | null>(null);
  const [admin, setAdmin] = useState<AdminUser | null>(null);
  const [agentCode, setAgentCode] = useState<string | null>(null);
  const [booting, setBooting] = useState(true);

  useEffect(() => {
    let cancelled = false;

    const bootstrap = async () => {
      const storedCode = readAgentCode();
      if (!storedCode) {
        // No agent code means we can't scope any admin request — login page
        // will prompt for it.
        if (!cancelled) setBooting(false);
        return;
      }

      // Cookie-first probe. apiFetch handles the access→refresh retry loop
      // internally, so a 401 here is terminal from the cookie side.
      // X-Agent-Code is still needed to pick the right agent-line scope
      // (subdomain identity, not credentials).
      try {
        const me = await apiFetch<AdminUser>("/api/v1/admin/auth/me", {
          agentCode: storedCode,
          silent401: true,
        });
        if (!cancelled) {
          setAdmin(me);
          setAgentCode(storedCode);
          setBooting(false);
        }
        return;
      } catch (err) {
        if (!(err instanceof ApiError) || err.status !== 401) {
          if (!cancelled) setBooting(false);
          return;
        }
      }

      // 401 path: cookie session is gone. Try the one-shot legacy bearer
      // upgrade for pre-migration agents.
      const legacy = getToken("agent");
      if (!legacy) {
        if (!cancelled) setBooting(false);
        return;
      }

      try {
        await apiFetch("/api/v1/auth/exchange", {
          method: "POST",
          token: legacy,
          agentCode: storedCode,
        });
        clearToken("agent");
        const me = await apiFetch<AdminUser>("/api/v1/admin/auth/me", {
          agentCode: storedCode,
          silent401: true,
        });
        if (!cancelled) {
          setAdmin(me);
          setAgentCode(storedCode);
          setTokenState(legacy);
        }
      } catch {
        clearToken("agent");
      } finally {
        if (!cancelled) setBooting(false);
      }
    };

    void bootstrap();
    return () => {
      cancelled = true;
    };
  }, []);

  const login = useCallback(
    async (inputAgentCode: string, username: string, password: string) => {
      const code = inputAgentCode.trim().toUpperCase();
      const res = await apiFetch<AdminLoginResponse>(
        "/api/v1/admin/auth/login",
        {
          method: "POST",
          body: { username: username.trim(), password },
          agentCode: code,
        },
      );
      // Backend Set-Cookie handles persistence; we still keep the returned
      // Bearer in memory so direct /api/v1/* calls that choose to forward it
      // stay dual-track during the migration. Deliberately NOT persisting
      // via setToken() now that cookies are authoritative — we don't want a
      // second source of truth in localStorage.
      writeAgentCode(code);
      setTokenState(res.token);
      setAgentCode(code);
      setAdmin(res.admin);
    },
    [],
  );

  const logout = useCallback(() => {
    // Fire-and-forget: UI clears state immediately; cookie clear is best-effort.
    // Forward X-Agent-Code so the backend scopes the cookie clear to the
    // correct agent line in local dev.
    void apiFetch("/api/v1/admin/auth/logout", {
      method: "POST",
      agentCode: agentCode ?? undefined,
    }).catch(() => undefined);
    clearToken("agent");
    clearAgentCode();
    setTokenState(null);
    setAdmin(null);
    setAgentCode(null);
  }, [agentCode]);

  // Real-time "kicked" stream. Mirrors the platform AuthContext — the SSE
  // event drives an immediate /admin/auth/me probe, and a 401 flushes state
  // back to the login page. EventSource doesn't carry X-Agent-Code, but the
  // SSE endpoint authenticates purely off the session cookie + RequireAdmin,
  // so subdomain routing is irrelevant here (the cookie is scoped per host).
  //
  // "concurrent_login" is presence-only: another tab just logged in as this
  // same agent admin. We MUST NOT re-probe /me — the server still considers
  // the admin enabled. Just drop local auth so AgentShell re-renders its
  // login modal. Keep the agent code in localStorage erased too so the modal
  // starts clean (mirrors the manual logout flow).
  useEffect(() => {
    if (!admin || !agentCode) return;
    const close = openSessionStream("/api/v1/admin/session/stream", {
      onKicked: () => {
        void (async () => {
          try {
            const me = await apiFetch<AdminUser>("/api/v1/admin/auth/me", {
              agentCode,
              silent401: true,
            });
            setAdmin(me);
          } catch (err) {
            if (err instanceof ApiError && err.status === 401) {
              clearToken("agent");
              clearAgentCode();
              setTokenState(null);
              setAdmin(null);
              setAgentCode(null);
            }
          }
        })();
      },
      onConcurrentLogin: () => {
        clearToken("agent");
        clearAgentCode();
        setTokenState(null);
        setAdmin(null);
        setAgentCode(null);
      },
    });
    return close;
  }, [admin, agentCode]);

  const value = useMemo<AgentAuthValue>(
    () => ({
      // Cookie auth means `token` may be null even when logged in; trust
      // `admin` (plus agentCode for scope) as the source of truth.
      isAuthed: Boolean(admin && agentCode),
      admin,
      token,
      agentCode,
      booting,
      login,
      logout,
    }),
    [token, admin, agentCode, booting, login, logout],
  );

  return (
    <AgentAuthContext.Provider value={value}>
      {children}
    </AgentAuthContext.Provider>
  );
}

export function useAgentAuth(): AgentAuthValue {
  const ctx = useContext(AgentAuthContext);
  if (!ctx) {
    throw new Error("useAgentAuth must be used inside AgentAuthProvider");
  }
  return ctx;
}
