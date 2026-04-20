// Shared fetch wrapper for all 3 surfaces (platform admin, agent admin, LIFF).
// Reads NEXT_PUBLIC_API_BASE_URL (default http://localhost:8080).

import type { ApiErrorBody } from "./types";

// Default to same-origin so cookies set by the Go backend (under
// /api/v1/*) stay in the browser's "first-party" context — required for
// HttpOnly session cookies to be sent on every subsequent request without
// cross-site gymnastics. next.config.ts rewrites /api/v1/* → API_UPSTREAM
// on the server, so the browser only ever sees same-origin URLs.
// Override via NEXT_PUBLIC_API_BASE_URL only when intentionally calling a
// different origin during local development.
export const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_BASE_URL?.replace(/\/$/, "") ?? "";

export class ApiError extends Error {
  status: number;
  code: string;
  details: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export type ApiFetchOptions = {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  token?: string | null;
  // Local-dev only: pass X-Agent-Code so agent-line scope works without real subdomains.
  agentCode?: string | null;
  // When true, don't throw on 401 — let caller decide (used during auth probe).
  silent401?: boolean;
  signal?: AbortSignal;
};

// Mirror of AGENT_CODE_STORAGE_KEY in app/(agent)/components/AuthContext.tsx.
// Inlined here to avoid creating an import edge from app/lib → the agent
// surface (lib stays surface-agnostic). The agent code is a subdomain
// identity hint, not a credential — the backend only honors X-Agent-Code on
// the agent.{base} host, so auto-forwarding it from storage is safe.
const AGENT_CODE_STORAGE_KEY = "win369.agent.code";

function readStoredAgentCode(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(AGENT_CODE_STORAGE_KEY);
  } catch {
    return null;
  }
}

// Auto-inject X-Agent-Code for agent-scope paths so per-tab proxy calls
// (e.g. /api/agent/services/sportbot/admin/...) don't have to thread the
// code through every fetch helper. LIFF paths must never receive it.
function shouldAutoInjectAgentCode(path: string): boolean {
  return path.startsWith("/api/agent/") || path.startsWith("/api/v1/admin/");
}

// Paths that must never trigger the refresh+retry dance. Calling refresh on
// these would either loop (the refresh endpoints themselves) or fight with
// the ongoing auth handshake (login/logout/exchange).
const NO_REFRESH_PATHS: ReadonlySet<string> = new Set([
  "/api/v1/auth/refresh",
  "/api/v1/admin/auth/refresh",
  "/api/v1/admin/auth/login",
  "/api/v1/auth/line/login",
  "/api/v1/auth/logout",
  "/api/v1/admin/auth/logout",
  "/api/v1/auth/exchange",
]);

// Single-flight slots for refresh: user vs admin have independent cookies,
// so we track two in-flight promises. Multiple concurrent 401s on the same
// surface must share the same refresh promise to avoid racing cookie writes.
let userRefreshInFlight: Promise<boolean> | null = null;
let adminRefreshInFlight: Promise<boolean> | null = null;

function refreshPathFor(originPath: string): string {
  return originPath.startsWith("/api/v1/admin/")
    ? "/api/v1/admin/auth/refresh"
    : "/api/v1/auth/refresh";
}

async function callRefresh(refreshPath: string): Promise<boolean> {
  const url = refreshPath.startsWith("http")
    ? refreshPath
    : `${API_BASE_URL}${refreshPath}`;
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "ngrok-skip-browser-warning": "true",
      },
      credentials: "include",
    });
    return res.ok;
  } catch {
    return false;
  }
}

function triggerRefresh(originPath: string): Promise<boolean> {
  const refreshPath = refreshPathFor(originPath);
  const isAdmin = refreshPath === "/api/v1/admin/auth/refresh";
  const slot = isAdmin ? adminRefreshInFlight : userRefreshInFlight;
  if (slot) return slot;
  const p = callRefresh(refreshPath).finally(() => {
    if (isAdmin) adminRefreshInFlight = null;
    else userRefreshInFlight = null;
  });
  if (isAdmin) adminRefreshInFlight = p;
  else userRefreshInFlight = p;
  return p;
}

type FetchOutcome<T> =
  | { kind: "ok"; value: T }
  | { kind: "err"; status: number; error: ApiError };

async function performFetch<T>(
  path: string,
  opts: ApiFetchOptions,
): Promise<FetchOutcome<T>> {
  const { method = "GET", body, token, agentCode, signal } = opts;

  const headers: Record<string, string> = {
    Accept: "application/json",
    "ngrok-skip-browser-warning": "true",
  };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (token) headers["Authorization"] = `Bearer ${token}`;
  const effectiveAgentCode =
    agentCode ?? (shouldAutoInjectAgentCode(path) ? readStoredAgentCode() : null);
  if (effectiveAgentCode) headers["X-Agent-Code"] = effectiveAgentCode;

  const url = path.startsWith("http") ? path : `${API_BASE_URL}${path}`;

  const res = await fetch(url, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal,
    credentials: "include",
  });

  if (res.status === 204) {
    return { kind: "ok", value: undefined as T };
  }

  const text = await res.text();
  let parsed: unknown = undefined;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      if (!res.ok) {
        return {
          kind: "err",
          status: res.status,
          error: new ApiError(res.status, "NON_JSON_RESPONSE", text),
        };
      }
    }
  }

  if (!res.ok) {
    const errBody = parsed as ApiErrorBody | undefined;
    const err = errBody?.error;
    return {
      kind: "err",
      status: res.status,
      error: new ApiError(
        res.status,
        err?.code ?? `HTTP_${res.status}`,
        err?.message ?? res.statusText,
        err?.details,
      ),
    };
  }

  return { kind: "ok", value: parsed as T };
}

export async function apiFetch<T = unknown>(
  path: string,
  opts: ApiFetchOptions = {},
): Promise<T> {
  const first = await performFetch<T>(path, opts);
  if (first.kind === "ok") return first.value;

  // Attempt refresh+retry on 401 unless this path is on the no-refresh list.
  // silent401 callers still benefit from the refresh attempt (so a probe can
  // recover a session); they only get to swallow the error if refresh fails.
  if (first.status === 401 && !NO_REFRESH_PATHS.has(path)) {
    const refreshed = await triggerRefresh(path);
    if (refreshed) {
      const second = await performFetch<T>(path, opts);
      if (second.kind === "ok") return second.value;
      if (second.status === 401 && opts.silent401) {
        throw new ApiError(401, "UNAUTHORIZED", "unauthorized");
      }
      throw second.error;
    }
  }

  if (first.status === 401 && opts.silent401) {
    throw new ApiError(401, "UNAUTHORIZED", "unauthorized");
  }
  throw first.error;
}
