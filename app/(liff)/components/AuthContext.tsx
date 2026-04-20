"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ReactNode } from "react";
import { usePathname } from "next/navigation";

import { apiFetch, ApiError } from "@/app/lib/api";
import {
  clearToken as clearStoredToken,
  getToken as getStoredToken,
} from "@/app/lib/auth-storage";
import { openSessionStream } from "@/app/lib/session-stream";
import type {
  LineLoginResponse,
  MeResponse,
  UserView,
} from "@/app/lib/types";

export type AuthState =
  | "loading"
  | "anonymous"
  | "authed-unbound"
  | "authed-bound";

export type BindResult =
  | { ok: true }
  | { ok: false; code: string; message: string };

type AuthContextValue = {
  state: AuthState;
  user: UserView | null;
  token: string | null;
  me: MeResponse | null;
  envError: string | null;
  loginWithLine: () => Promise<void>;
  bindAgent: (code: string) => Promise<BindResult>;
  logout: () => Promise<void>;
  refreshMe: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

function userViewFromMe(me: MeResponse): UserView {
  return {
    id: me.id,
    line_user_id: me.line_user_id,
    display_name: me.display_name,
    picture_url: me.picture_url,
    agent_line_id: me.agent_line_id,
  };
}

// Invite-link ref param handling. Agents share URLs like
// https://win365.mochi.services/?ref=A001; we stash the code in sessionStorage
// so the LINE login round-trip can consume it after the redirect, then strip
// it from the address bar.
const REF_STORAGE_KEY = "win369.liff.ref";

function captureRefFromUrl(): void {
  if (typeof window === "undefined") return;
  try {
    const url = new URL(window.location.href);
    const ref = url.searchParams.get("ref");
    if (!ref) return;
    window.sessionStorage.setItem(REF_STORAGE_KEY, ref);
    url.searchParams.delete("ref");
    window.history.replaceState({}, "", url.toString());
  } catch {
    // ignore
  }
}

function readStoredRef(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage.getItem(REF_STORAGE_KEY);
  } catch {
    return null;
  }
}

function clearStoredRef(): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(REF_STORAGE_KEY);
  } catch {
    // ignore
  }
}

// Decode the JWT payload without verification — we only need `exp` locally
// to decide whether to reuse or refresh. LINE will re-verify server-side.
function isIdTokenExpired(idToken: string): boolean {
  try {
    const parts = idToken.split(".");
    if (parts.length !== 3) return true;
    const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "===".slice((b64.length + 3) % 4);
    const payload = JSON.parse(atob(padded));
    if (typeof payload.exp !== "number") return true;
    // 30s skew so we don't send a token that'll expire mid-flight.
    return Date.now() >= (payload.exp - 30) * 1000;
  } catch {
    return true;
  }
}

// isInLineClient detects the LINE in-app browser via User-Agent. Used to
// decide whether to auto-trigger login on boot — external browsers still
// require an explicit button press to avoid surprise OAuth redirects.
function isInLineClient(): boolean {
  if (typeof navigator === "undefined") return false;
  return /Line\//i.test(navigator.userAgent);
}

async function initLiffAndGetIdToken(
  liffId: string,
): Promise<{ idToken: string | null; redirected: boolean }> {
  if (typeof window === "undefined") {
    return { idToken: null, redirected: false };
  }
  // Dynamic import so @line/liff is never evaluated during SSR.
  const mod = await import("@line/liff");
  const liff = mod.default;
  await liff.init({ liffId });
  if (!liff.isLoggedIn()) {
    liff.login();
    return { idToken: null, redirected: true };
  }
  const idToken = liff.getIDToken();
  if (!idToken || isIdTokenExpired(idToken)) {
    // LIFF caches the id_token; if it has expired there is no refresh API —
    // drop the LINE session and re-login to mint a fresh one.
    try {
      liff.logout();
    } catch {
      // ignore — logout may throw if session is already gone
    }
    liff.login();
    return { idToken: null, redirected: true };
  }
  return { idToken, redirected: false };
}

type LiffAuthProviderProps = {
  children: ReactNode;
};

export function LiffAuthProvider({ children }: LiffAuthProviderProps) {
  const liffId = process.env.NEXT_PUBLIC_LIFF_ID ?? "";
  const envError = liffId
    ? null
    : "NEXT_PUBLIC_LIFF_ID is not configured. LIFF login is disabled.";

  const [token, setTokenState] = useState<string | null>(null);
  const [user, setUser] = useState<UserView | null>(null);
  const [me, setMe] = useState<MeResponse | null>(null);
  const [state, setState] = useState<AuthState>("loading");
  const bootRef = useRef(false);
  const pathname = usePathname();
  const stateRef = useRef<AuthState>("loading");
  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  const applyAnonymous = useCallback(() => {
    clearStoredToken("user");
    setTokenState(null);
    setUser(null);
    setMe(null);
    setState("anonymous");
  }, []);

  const fetchMe = useCallback(
    async () => {
      try {
        // Cookie is the only credential post-migration. Upgrade paths go
        // through /auth/exchange before reaching this call, so the cookie
        // is already in place by the time we probe /me.
        const meResp = await apiFetch<MeResponse>("/api/v1/me", {
          silent401: true,
        });
        setMe(meResp);
        setUser(userViewFromMe(meResp));
        setState(
          meResp.agent_line_id ? "authed-bound" : "authed-unbound",
        );
        return true;
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          applyAnonymous();
          return false;
        }
        // Network or other error — treat as anonymous to be safe.
        setState("anonymous");
        return false;
      }
    },
    [applyAnonymous],
  );

  const loginWithLine = useCallback(async () => {
    if (!liffId) return;
    try {
      setState("loading");
      const { idToken, redirected } = await initLiffAndGetIdToken(liffId);
      if (redirected) {
        // Full page redirect in progress; stop here.
        return;
      }
      if (!idToken) {
        setState("anonymous");
        return;
      }
      const resp = await apiFetch<LineLoginResponse>(
        "/api/v1/auth/line/login",
        {
          method: "POST",
          body: { id_token: idToken },
        },
      );
      // Session now lives in an HttpOnly cookie set by the backend; we keep
      // the token in memory only so downstream callers that still accept a
      // bearer param (e.g. ServicesGrid) keep working during the dual-track
      // window. Nothing touches localStorage on the happy path anymore.
      setTokenState(resp.token);
      setUser(resp.user);
      if (!resp.user.agent_line_id) {
        // New user. If an invite ref is stashed from the URL, try to auto-bind
        // before falling back to the manual entry step. Bad refs silently drop
        // through so the user still sees the bind form.
        const storedRef = readStoredRef();
        if (storedRef) {
          try {
            const bindResp = await apiFetch<LineLoginResponse>(
              "/api/v1/auth/bind-agent",
              {
                method: "POST",
                body: { agent_code: storedRef.trim() },
                token: resp.token,
              },
            );
            setTokenState(bindResp.token);
            setUser(bindResp.user);
            await fetchMe();
            clearStoredRef();
            return;
          } catch {
            // Invalid / disabled / already-bound code — clear and let the user
            // enter manually.
            clearStoredRef();
          }
        }
        setMe(null);
        setState("authed-unbound");
      } else {
        // Pull full /me so we get agent_line_code/name.
        await fetchMe();
      }
    } catch (err) {
      // Backend rejected the id_token (usually because LIFF handed us a
      // cached-but-expired one). Drop the LINE session and kick off a fresh
      // login redirect — otherwise the UI sits forever on the welcome screen.
      if (err instanceof ApiError && err.code === "INVALID_ID_TOKEN") {
        try {
          const mod = await import("@line/liff");
          const liff = mod.default;
          try {
            liff.logout();
          } catch {
            // ignore
          }
          liff.login();
          return;
        } catch {
          // fall through to anonymous
        }
      }
      applyAnonymous();
    }
  }, [applyAnonymous, fetchMe, liffId]);

  const bindAgent = useCallback(
    async (code: string): Promise<BindResult> => {
      const trimmed = code.trim();
      if (!trimmed) {
        return {
          ok: false,
          code: "EMPTY_CODE",
          message: "請輸入代理編號",
        };
      }
      try {
        const resp = await apiFetch<LineLoginResponse>(
          "/api/v1/auth/bind-agent",
          {
            method: "POST",
            body: { agent_code: trimmed },
          },
        );
        setTokenState(resp.token);
        setUser(resp.user);
        await fetchMe();
        return { ok: true };
      } catch (err) {
        if (err instanceof ApiError) {
          return {
            ok: false,
            code: err.code,
            message: mapBindErrorMessage(err),
          };
        }
        return {
          ok: false,
          code: "NETWORK_ERROR",
          message: "綁定失敗，請檢查網路後再試",
        };
      }
    },
    [fetchMe],
  );

  const logout = useCallback(async () => {
    // Fire-and-forget: the cookie is HttpOnly so only the server can clear it;
    // if the request fails we still wipe local state so the UI doesn't lie.
    try {
      await apiFetch("/api/v1/auth/logout", { method: "POST" });
    } catch {
      // ignore — cookie may already be expired/cleared
    }
    applyAnonymous();
  }, [applyAnonymous]);

  const refreshMe = useCallback(async () => {
    await fetchMe();
  }, [fetchMe]);

  useEffect(() => {
    if (bootRef.current) return;
    bootRef.current = true;

    if (typeof window === "undefined") return;

    // Run this before reading the token so an already-logged-in user who
    // clicks a fresh invite link still captures the ref. The ref only takes
    // effect if they become unbound later — existing bindings are sticky.
    captureRefFromUrl();

    void (async () => {
      // Preferred path: rely on the HttpOnly session cookie. `silent401:true`
      // lets us distinguish "no session" from a real error without spamming
      // the console on first visit.
      const cookieOk = await fetchMe();
      if (cookieOk) return;

      // Upgrade path for returning users whose session still lives in
      // localStorage from the pre-cookie build. Exchange once, drop the
      // legacy token, then re-probe /me to confirm the cookie took.
      const legacy = getStoredToken("user");
      if (legacy) {
        try {
          await apiFetch("/api/v1/auth/exchange", {
            method: "POST",
            token: legacy,
          });
          clearStoredToken("user");
          const upgraded = await fetchMe();
          if (upgraded) return;
        } catch {
          // Legacy token rejected (expired / revoked). Fall through to the
          // LINE re-login flow below and drop the stale key so we don't keep
          // retrying it on every boot.
          clearStoredToken("user");
        }
      }

      // No session at all — fall back to the existing LINE login bootstrap.
      // In-app browser already has a LINE session; auto-kick the flow so the
      // user lands straight on the catalog.
      if (isInLineClient()) {
        void loginWithLine();
        return;
      }

      // External browser: probe LIFF to detect a just-returned OAuth session.
      // When the user clicks "登入 LINE" and LINE redirects back, LIFF already
      // holds a live session on boot — without this probe the user would have
      // to click the button a second time to actually exchange the id_token.
      // First-time visitors with no session fall through to "anonymous" and
      // see the manual button as before.
      if (!liffId) {
        setState("anonymous");
        return;
      }
      try {
        const mod = await import("@line/liff");
        const liff = mod.default;
        await liff.init({ liffId });
        if (liff.isLoggedIn()) {
          void loginWithLine();
          return;
        }
      } catch {
        // init failed — treat as anonymous, button will retry
      }
      setState("anonymous");
    })();
  }, [fetchMe, liffId, loginWithLine]);

  // Re-probe /me on client-side navigation so a just-disabled user sees the
  // DisabledUserModal without a manual reload. The first mount already fetches
  // via the boot effect above; skip here by gating on bootRef.
  useEffect(() => {
    if (!bootRef.current) return;
    if (
      stateRef.current !== "authed-bound" &&
      stateRef.current !== "authed-unbound"
    ) {
      return;
    }
    void fetchMe();
  }, [pathname, fetchMe]);

  // Coming back from background (tab switch, PWA resume) — same rationale.
  useEffect(() => {
    if (typeof document === "undefined") return;
    const onVisibility = () => {
      if (document.visibilityState !== "visible") return;
      if (
        stateRef.current !== "authed-bound" &&
        stateRef.current !== "authed-unbound"
      ) {
        return;
      }
      void fetchMe();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [fetchMe]);

  // Real-time "kicked" stream: when the backend flags our user disabled (or
  // the agent line is disabled / purged), the SSE event fires instead of
  // waiting on the next nav or visibility re-probe. The handler defers to
  // fetchMe, so the DisabledUserModal trigger (me.enabled === false) remains
  // the single source of truth.
  //
  // "concurrent_login" is a separate, presence-only signal: another tab just
  // logged in as the same LINE user. The server state is still "enabled", so
  // we MUST NOT fetchMe (it would succeed and defeat the kick). Just drop
  // local auth — applyAnonymous resets state to "anonymous", which naturally
  // remounts LoginModal for this flow (no explicit route needed).
  useEffect(() => {
    if (state !== "authed-bound" && state !== "authed-unbound") return;
    const close = openSessionStream("/api/v1/session/stream", {
      onKicked: () => {
        void fetchMe();
      },
      onConcurrentLogin: () => {
        applyAnonymous();
      },
    });
    return close;
  }, [state, fetchMe, applyAnonymous]);

  const value = useMemo<AuthContextValue>(
    () => ({
      state,
      user,
      token,
      me,
      envError,
      loginWithLine,
      bindAgent,
      logout,
      refreshMe,
    }),
    [
      state,
      user,
      token,
      me,
      envError,
      loginWithLine,
      bindAgent,
      logout,
      refreshMe,
    ],
  );

  return (
    <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
  );
}

export function useLiffAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useLiffAuth must be used within <LiffAuthProvider>");
  }
  return ctx;
}

function mapBindErrorMessage(err: ApiError): string {
  switch (err.code) {
    case "ALREADY_BOUND":
      return "此帳號已完成綁定，無法再次變更";
    case "AGENT_LINE_NOT_FOUND":
      return "代理編號不存在，請確認後再試";
    case "AGENT_LINE_DISABLED":
      return "此代理線目前已停用，請聯絡客服";
    case "UNAUTHORIZED":
      return "登入狀態已失效，請重新登入";
    default:
      return err.message || "綁定失敗，請稍後再試";
  }
}
