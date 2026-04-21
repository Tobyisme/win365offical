// Typed thin wrapper around apiFetch for sportbot admin endpoints.
//
// The win369 Go backend reverse-proxies /api/agent/services/sportbot/* to
// the upstream sportbot FastAPI container, injecting the admin internal
// token and X-Agent-Scope header server-side. The browser must NEVER
// attach those itself. Upstream `agent_admin_base_url` is the host root
// (no `/api` suffix), so from the browser we append `/api/admin/...`
// exactly as the upstream FastAPI router expects.
//
// All types below mirror the upstream sportbot DTOs verbatim — the Go
// proxy is transparent, so the contract is identical to what the upstream
// frontend sees from sportbot's FastAPI directly.

import { useMemo } from "react";

import { apiFetch } from "@/app/lib/api";
import { useServicePrefix } from "@/app/lib/service-prefix";

// --- Sport / league ---
export type SportKey =
  | "nba"
  | "kbl"
  | "cba"
  | "b1"
  | "mlb"
  | "npb"
  | "cpbl"
  | "kbo"
  | "soccer";
export type SportFilter = SportKey | "all";

export const SPORT_LABELS: Record<SportKey, string> = {
  nba: "NBA",
  kbl: "韓籃",
  cba: "中籃",
  b1: "日籃",
  mlb: "MLB",
  npb: "日棒",
  cpbl: "中職",
  kbo: "韓棒",
  soccer: "足球",
};

export const SPORT_FILTER_LABELS: Record<SportFilter, string> = {
  all: "全部",
  ...SPORT_LABELS,
};

export const SPORT_OPTIONS: SportKey[] = [
  "nba",
  "kbl",
  "cba",
  "b1",
  "mlb",
  "npb",
  "cpbl",
  "kbo",
  "soccer",
];
export const SPORT_FILTER_OPTIONS: SportFilter[] = ["all", ...SPORT_OPTIONS];

// --- DTO types (mirror upstream) ---
export interface AuthCode {
  id: number;
  code: string;
  platform: string;
  member_account: string;
  duration_days: number;
  max_uses: number;
  used_count: number;
  is_active: boolean;
  note: string;
  agent_id: number | null;
  created_at: string;
}

export interface Subscription {
  id: number;
  line_user_id: string;
  line_display_name: string;
  auth_code: string;
  activated_at: string;
  expires_at: string;
  is_active: boolean;
  remaining_days: number | null;
  is_permanent: boolean;
}

export interface GameOdds {
  id: number;
  sport: SportKey;
  league: string;
  alliance_id: number;
  game_date: string;
  game_seq: string;
  game_id: string;
  game_status?: string;
  away_score?: number | null;
  home_score?: number | null;
  tw_handicap_result_side?: "away" | "home" | null;
  tw_moneyline_result_side?: "away" | "home" | "draw" | null;
  tw_total_result_side?: "away" | "home" | null;
  game_time: string;
  away_team: string;
  home_team: string;
  intl_handicap_side: string;
  intl_handicap_win: string;
  intl_handicap_pct: string;
  intl_total: string;
  tw_handicap_side: string;
  tw_handicap_spread: string;
  tw_handicap_odds: string;
  tw_moneyline_away: string;
  tw_moneyline_home: string;
  tw_moneyline_draw?: string;
  tw_total_side: string;
  tw_total_line: string;
  tw_total_odds: string;
}

export interface Recommendation {
  id: number;
  game_odds_id: number;
  game_date: string;
  pick: string;
  pick_type: string;
  pick_result_side?: "away" | "home" | "draw" | null;
  analysis: string;
  is_published: boolean;
  game_odds?: GameOdds;
}

export interface OddsResponse {
  odds: GameOdds[];
  count: number;
  expected_count: number | null;
  source: "database" | "sync" | "empty";
  sport: SportKey;
}

export interface OddsSyncDispatchResponse {
  queued: boolean;
  game_date: string;
  sport: SportKey;
  workflow: string;
  repository: string;
}

export interface Agent {
  id: number;
  agent_code: string;
  name: string;
  welcome_message: string;
  platform_inquiry_reply: string;
  is_active: boolean;
  created_at: string;
  codes_count: number;
  subscriptions_count: number;
}

export interface AgentBinding {
  id: number;
  line_user_id: string;
  agent_id: number;
  line_display_name: string | null;
  created_at: string;
}

export interface CreateAgentPayload {
  agent_code: string;
  name?: string;
  welcome_message?: string;
  platform_inquiry_reply?: string;
}

export interface UpdateAgentPayload {
  agent_code?: string;
  name?: string;
  welcome_message?: string;
  platform_inquiry_reply?: string;
  is_active?: boolean;
}

export interface CreateCodePayload {
  custom_code?: string;
  duration_days: number;
  max_uses: number;
  platform: string;
  member_account: string;
  note?: string;
  agent_id?: number;
}

// Upstream sportbot FastAPI admin subtree — whatever the router expects
// AFTER the proxy prefix. Kept as a constant so the per-section helpers
// below read cleanly.
const ADMIN = "/api/admin";

function buildQuery(parts: Array<string | false | null | undefined>): string {
  const filtered = parts.filter(
    (p): p is string => typeof p === "string" && p.length > 0,
  );
  return filtered.length ? `?${filtered.join("&")}` : "";
}

// createSportbotApi builds the per-request API object. The prefix is
// injected so the SAME tab components can call either the agent proxy
// (`/api/agent/services/sportbot`) or the platform proxy
// (`/api/platform/services/sportbot`) depending on which dispatcher mounted
// them. Returned object is a plain literal — safe to memoize on prefix.
export function createSportbotApi(prefix: string) {
  const BASE = `${prefix}${ADMIN}`;
  return {
    codes: {
      list: () => apiFetch<{ codes: AuthCode[] }>(`${BASE}/codes`),
      create: (payload: CreateCodePayload) =>
        apiFetch<{ code: AuthCode }>(`${BASE}/codes`, {
          method: "POST",
          body: payload,
        }),
      toggle: (id: number, is_active: boolean) =>
        apiFetch<{ code: AuthCode }>(`${BASE}/codes/${id}`, {
          method: "PATCH",
          body: { is_active },
        }),
      delete: (id: number) =>
        apiFetch<{ ok: boolean }>(`${BASE}/codes/${id}`, { method: "DELETE" }),
    },
    subscriptions: {
      list: () =>
        apiFetch<{ subscriptions: Subscription[] }>(`${BASE}/subscriptions`),
    },
    odds: {
      list: (game_date?: string, sport: SportKey = "nba") =>
        apiFetch<OddsResponse>(
          `${BASE}/odds${buildQuery([
            game_date ? `game_date=${game_date}` : "",
            `sport=${sport}`,
          ])}`,
        ),
      sync: (game_date?: string, sport: SportKey = "nba") =>
        apiFetch<OddsResponse>(`${BASE}/odds/sync`, {
          method: "POST",
          body: {
            ...(game_date ? { game_date } : {}),
            sport,
          },
        }),
      dispatchSync: (game_date?: string, sport: SportKey = "nba") =>
        apiFetch<OddsSyncDispatchResponse>(`${BASE}/odds/sync/dispatch`, {
          method: "POST",
          body: {
            ...(game_date ? { game_date } : {}),
            sport,
          },
        }),
    },
    recommendations: {
      list: (
        game_date?: string,
        options?: {
          includeFinal?: boolean;
          allDates?: boolean;
          sport?: SportKey;
        },
      ) =>
        apiFetch<{ recommendations: Recommendation[] }>(
          `${BASE}/recommendations${buildQuery([
            game_date ? `game_date=${game_date}` : "",
            options?.includeFinal ? "include_final=true" : "",
            options?.allDates ? "all_dates=true" : "",
            options?.sport ? `sport=${options.sport}` : "",
          ])}`,
        ),
      save: (payload: {
        id?: number;
        game_odds_id: number;
        game_date: string;
        pick: string;
        pick_type: string;
        pick_result_side?: "away" | "home" | "draw" | null;
        analysis: string;
        is_published: boolean;
      }) =>
        apiFetch<{ recommendation: Recommendation }>(
          `${BASE}/recommendations`,
          {
            method: "POST",
            body: payload,
          },
        ),
      togglePublish: (id: number, is_active: boolean) =>
        apiFetch<{ recommendation: Recommendation }>(
          `${BASE}/recommendations/${id}/publish`,
          {
            method: "PATCH",
            body: { is_active },
          },
        ),
      delete: (id: number) =>
        apiFetch<{ ok: boolean }>(`${BASE}/recommendations/${id}`, {
          method: "DELETE",
        }),
    },
    agents: {
      list: () => apiFetch<{ agents: Agent[] }>(`${BASE}/agents`),
      create: (payload: CreateAgentPayload) =>
        apiFetch<{ agent: Agent }>(`${BASE}/agents`, {
          method: "POST",
          body: payload,
        }),
      update: (id: number, payload: UpdateAgentPayload) =>
        apiFetch<{ agent: Agent }>(`${BASE}/agents/${id}`, {
          method: "PATCH",
          body: payload,
        }),
      delete: (id: number) =>
        apiFetch<{ ok: boolean }>(`${BASE}/agents/${id}`, { method: "DELETE" }),
      listBindings: (agentId: number) =>
        apiFetch<{ bindings: AgentBinding[] }>(
          `${BASE}/agents/${agentId}/bindings`,
        ),
      deleteBinding: (bindingId: number) =>
        apiFetch<{ ok: boolean }>(`${BASE}/agents/bindings/${bindingId}`, {
          method: "DELETE",
        }),
    },
  };
}

export type SportbotApi = ReturnType<typeof createSportbotApi>;

// useSportbotApi is the hook every sportbot tab component now uses. Reads
// the prefix from ServicePrefixProvider (agent or platform) and memoizes
// the API object so effects depending on `api.*` don't re-fire each render.
export function useSportbotApi(): SportbotApi {
  const prefix = useServicePrefix("sportbot");
  return useMemo(() => createSportbotApi(prefix), [prefix]);
}
