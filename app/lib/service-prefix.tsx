"use client";

// ServicePrefixContext carries the per-request proxy prefix that each tab
// component (sportbot / bailine / …) needs to prepend to its upstream admin
// paths. Two dispatchers feed this:
//
//   - /agent/services/[code]/[tab] → "/api/agent/services/<code>"  (scoped)
//   - /platform/services/[code]/[tab] → "/api/platform/services/<code>" (full)
//
// Putting this in context (rather than a module-level constant in each
// _lib/api.ts) is what lets us reuse the SAME tab components across both
// dispatchers — agent view is agent-scoped; platform view gets full super-
// admin data back because the backend skips X-Agent-Scope on /api/platform.

import { createContext, useContext, type ReactNode } from "react";

// Default falls back to agent scope so that any tab component rendered
// outside a provider (e.g. accidental misuse, old story tests) still pings
// the agent proxy rather than crashing with an empty string.
const DEFAULT_PREFIX_FOR: (code: string) => string = (code) =>
  `/api/agent/services/${code}`;

const ServicePrefixContext = createContext<string>("");

export function ServicePrefixProvider({
  prefix,
  children,
}: {
  prefix: string;
  children: ReactNode;
}) {
  return (
    <ServicePrefixContext.Provider value={prefix}>
      {children}
    </ServicePrefixContext.Provider>
  );
}

// useServicePrefix returns the full proxy prefix for the current tab, e.g.
// "/api/agent/services/sportbot" or "/api/platform/services/bailine".
// The optional fallbackCode lets callers pin a default if the provider
// wasn't set (mirrors DEFAULT_PREFIX_FOR). Most tab files should pass their
// own service code so misconfiguration is loud (empty string would 404).
export function useServicePrefix(fallbackCode?: string): string {
  const fromCtx = useContext(ServicePrefixContext);
  if (fromCtx) return fromCtx;
  if (fallbackCode) return DEFAULT_PREFIX_FOR(fallbackCode);
  return "";
}
