// Typed thin wrapper around apiFetch for bailine admin endpoints.
//
// The win369 Go backend reverse-proxies /api/agent/services/bailine/* to the
// upstream bailine Express container, injecting `Authorization: Bearer …` and
// `X-Agent-Scope: …` server-side. The browser must NEVER attach those headers
// itself. We just prefix every upstream path that bailine's Express router
// expects (e.g. `/api/admin/bac/...`) with `/api/agent/services/bailine` and
// delegate to apiFetch — which handles cookie auth, 401 refresh-retry and
// JSON parsing uniformly for us.
//
// All types below mirror the upstream bailine admin DTOs verbatim — they are
// the contract the Express router hands back through the proxy.

import { apiFetch } from "@/app/lib/api";

const PREFIX = "/api/agent/services/bailine";

export interface BacUser {
  id: number;
  line_user_id: string;
  line_display_name: string | null;
  total_hours: number;
  first_used_at: string | null;
  expires_at: string | null;
  is_active: boolean;
  has_used_trial: boolean;
  agent_id: number | null;
  activated_at: string;
}

export interface BacConfigEntry {
  key: string;
  value: number;
  updated_at: string;
}

export interface BacPrediction {
  id: number;
  table_id: string;
  shoe: number;
  round: number;
  prediction: string;
  actual: string | null;
  is_correct: boolean | null;
  signal_strength: number | null;
  signal_factors: Record<string, number> | null;
  session_type: string;
  created_at: string;
}

export interface BacStats {
  total: { count: number; correct: number; rate: number };
  recent: { count: number; correct: number; rate: number };
  by_table: { table_id: string; count: number; correct: number; rate: number }[];
  by_type: { session_type: string; count: number; correct: number; rate: number }[];
}

export interface BacAgent {
  id: number;
  agent_code: string;
  name: string;
  is_active: boolean;
  user_count: number;
  created_at: string;
}

export interface BacSession {
  userId: string;
  displayName?: string;
  type: string;
  tableId?: string;
  platform?: string;
  startedAt: number;
  paused?: boolean;
}

export interface BacTimerInfo {
  userId: string;
  action: "set" | "warning" | "expire" | "add_time";
  expiresAt: number;
  totalHours: number;
  remaining: { hours: number; minutes: number };
  timestamp: number;
}

export interface BacCommandAck {
  action: string;
  userId: string;
  sessionType?: string;
  success: boolean;
  timestamp: number;
}

export interface BacFactorAccuracy {
  hits: number;
  total: number;
}

export type BacAccuracyMap = Record<string, Record<string, BacFactorAccuracy>>;

export interface BacWsTableState {
  table_id: string;
  table_name: string;
  event: string;
  shoe: number;
  round: number;
  dealer: string;
  totalplayers: number;
}

export interface BacWsPrediction {
  tableId: string;
  tableName: string;
  shoe: number;
  round: number;
  winner: string;
  winnerLabel: string;
  sessionType: string;
  prediction: {
    predLabel: string;
    strength: number;
    suggestion: string;
    shoeType: string;
    factors: Record<string, number>;
  };
  sessionCount: number;
}

// Upstream bailine Express admin base — whatever the router expects AFTER
// the proxy prefix. Kept as a constant so the per-section helpers below read
// cleanly.
const ADMIN = "/api/admin";

export const bailineApi = {
  agents: {
    list: () => apiFetch<{ agents: BacAgent[] }>(`${PREFIX}${ADMIN}/agents`),
    create: (payload: { agent_code: string; name: string }) =>
      apiFetch<{ agent: BacAgent }>(`${PREFIX}${ADMIN}/agents`, {
        method: "POST",
        body: payload,
      }),
    update: (id: number, payload: { name?: string; is_active?: boolean }) =>
      apiFetch<{ agent: BacAgent }>(`${PREFIX}${ADMIN}/agents/${id}`, {
        method: "PATCH",
        body: payload,
      }),
    delete: (id: number) =>
      apiFetch<{ ok: boolean }>(`${PREFIX}${ADMIN}/agents/${id}`, {
        method: "DELETE",
      }),
  },
  users: {
    list: () => apiFetch<{ users: BacUser[] }>(`${PREFIX}${ADMIN}/users`),
    update: (
      id: number,
      payload: { total_hours?: number; expires_at?: string; is_active?: boolean },
    ) =>
      apiFetch<{ user: BacUser }>(`${PREFIX}${ADMIN}/users/${id}`, {
        method: "PATCH",
        body: payload,
      }),
    toggle: (id: number) =>
      apiFetch<{ user: BacUser }>(`${PREFIX}${ADMIN}/users/${id}/toggle`, {
        method: "PATCH",
      }),
    addTime: (id: number, hours: number, notify: boolean = true) =>
      apiFetch<{ user: BacUser }>(`${PREFIX}${ADMIN}/users/${id}/add-time`, {
        method: "POST",
        body: { hours, notify },
      }),
    notify: (id: number, message: string) =>
      apiFetch<{ ok: boolean }>(`${PREFIX}${ADMIN}/users/${id}/notify`, {
        method: "POST",
        body: { message },
      }),
  },
  analysis: {
    getConfig: () =>
      apiFetch<{ config: BacConfigEntry[] | Record<string, number> }>(
        `${PREFIX}${ADMIN}/analysis/config`,
      ),
    updateConfig: (updates: Record<string, number>) =>
      apiFetch<{ config: BacConfigEntry[] | Record<string, number> }>(
        `${PREFIX}${ADMIN}/analysis/config`,
        {
          method: "PATCH",
          body: updates,
        },
      ),
    accuracy: () =>
      apiFetch<{ accuracies: BacAccuracyMap }>(
        `${PREFIX}${ADMIN}/analysis/accuracy`,
      ),
  },
  stats: {
    get: (days: number = 7) =>
      apiFetch<BacStats>(`${PREFIX}${ADMIN}/stats?days=${days}`),
    predictions: (limit: number = 50) =>
      apiFetch<{ predictions: BacPrediction[] }>(
        `${PREFIX}${ADMIN}/predictions?limit=${limit}`,
      ),
  },
  scan: {
    status: () => apiFetch<{ running: boolean }>(`${PREFIX}${ADMIN}/scan`),
    start: (platform?: "mt" | "dg") =>
      apiFetch<{ ok: boolean }>(`${PREFIX}${ADMIN}/scan/start`, {
        method: "POST",
        body: platform ? { platform } : {},
      }),
    stop: (platform?: "mt" | "dg") =>
      apiFetch<{ ok: boolean }>(`${PREFIX}${ADMIN}/scan/stop`, {
        method: "POST",
        body: platform ? { platform } : {},
      }),
  },
};

// Build the WS URL for the dashboard stream. Proxy path matches the upstream
// `/ws/dashboard` route; `/api/agent/services/bailine/ws/dashboard` is
// upgraded and piped by the Go backend. We deliberately DO NOT attach a
// `?token=` query param — auth piggy-backs on the same cookie the proxy uses
// for HTTP, so the server wrapper can inject the upstream credentials during
// the upgrade handshake.
//
// The `?agent_code=…` query param, on the other hand, IS required on the
// agent subdomain: the WebSocket browser API can't set custom request
// headers, so the agent-line resolver middleware relies on the query fallback
// to scope the upgrade to the right tenant. Read from the same localStorage
// key AgentAuthContext writes after login.
export function bailineDashboardWsUrl(): string {
  if (typeof window === "undefined") return "";
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  let agentCode = "";
  try {
    agentCode = window.localStorage.getItem("win369.agent.code") ?? "";
  } catch {
    // localStorage access blocked (private mode?); the upgrade will 403 and
    // useBailineWs will loop its 3s reconnect — not great, but bounded.
  }
  const qs = agentCode ? `?agent_code=${encodeURIComponent(agentCode)}` : "";
  return `${proto}//${window.location.host}${PREFIX}/ws/dashboard${qs}`;
}
