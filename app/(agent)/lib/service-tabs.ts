// Per-service admin-tab registry consumed by the agent-line sidebar and the
// /agent/services/[code]/[tab] route group.
//
// Phase-2 (this commit) just reserves the slots so the sidebar can render the
// nested navigation; Phase-3 will plug in the actual ported UI for each tab.
// Keeping the map here (rather than deriving from backend metadata) means the
// frontend can decide which tabs to surface even before the upstream service
// exposes a manifest — each entry corresponds to a known slice of functionality
// being migrated from the legacy sportbot / bailine dashboards.
//
// Conventions:
//  - `slug` is the URL segment under /agent/services/{code}/{slug}. Keep it
//    lowercase kebab-free so the Next.js route file ([tab]/page.tsx) can map
//    directly without extra normalisation.
//  - `label` is the human-facing sidebar label (zh-TW).
//  - UNKNOWN_SERVICE_TABS is the fallback shown for has_agent_admin services
//    whose tab layout hasn't been defined yet — a single "管理" slot so the
//    admin can at least reach the service's index page once Phase-3 lands.

export type ServiceAdminTab = {
  slug: string;
  label: string;
};

// Tab layout per known service. Codes match services.code in the database.
export const SERVICE_ADMIN_TABS: Record<string, ServiceAdminTab[]> = {
  sportbot: [
    { slug: "analysis", label: "盤口分析" },
    { slug: "recommended", label: "推薦牌卡" },
    { slug: "records", label: "推薦紀錄" },
    { slug: "codes", label: "授權碼" },
    { slug: "subscriptions", label: "訂閱戶" },
    { slug: "agents", label: "代理商" },
    { slug: "lottery539", label: "539" },
  ],
  bailine: [
    { slug: "dashboard", label: "Dashboard" },
    { slug: "overview", label: "Overview" },
    { slug: "analysis", label: "Analysis" },
    { slug: "stats", label: "Stats" },
  ],
};

// Fallback for has_agent_admin services we don't have an explicit tab layout
// for yet. Rendering a single "管理" slot (vs. nothing) keeps the sidebar
// behaviour predictable and avoids a dead-end expand.
export const UNKNOWN_SERVICE_TABS: ServiceAdminTab[] = [
  { slug: "index", label: "管理" },
];

// tabsForService normalises the lookup. Unknown service codes transparently
// fall back to UNKNOWN_SERVICE_TABS so callers don't have to null-check.
export function tabsForService(code: string): ServiceAdminTab[] {
  const tabs = SERVICE_ADMIN_TABS[code.toLowerCase()];
  return tabs ?? UNKNOWN_SERVICE_TABS;
}
