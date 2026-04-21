// Super-admin tab registry for /platform/services/{code}/{tab}. Deliberately
// a superset of the per-agent SERVICE_ADMIN_TABS: platform admins operate the
// upstream service across ALL agent lines, so they see everything — including
// the cross-line tabs (stats / predictions / scan / 539 / subscriptions /
// agents) that the agent-line view intentionally hides.
//
// The slugs still match the file names under
// app/(agent)/agent/services/_tabs/{code}/*.tsx because both dispatchers
// share the same tab components; only the API prefix (via
// ServicePrefixProvider) differs.

export type PlatformServiceTab = {
  slug: string;
  label: string;
};

export const PLATFORM_SERVICE_TABS: Record<string, PlatformServiceTab[]> = {
  sportbot: [
    { slug: "analysis", label: "盤口分析" },
    { slug: "recommended", label: "已推薦" },
    { slug: "records", label: "歷史紀錄" },
    { slug: "codes", label: "授權碼" },
    { slug: "subscriptions", label: "訂閱戶" },
    { slug: "agents", label: "代理商" },
    { slug: "lottery539", label: "539" },
  ],
  bailine: [
    { slug: "dashboard", label: "即時監控" },
    { slug: "overview", label: "用戶設定" },
    { slug: "analysis", label: "參數設定" },
    { slug: "stats", label: "命中率統計" },
  ],
};

export const PLATFORM_UNKNOWN_SERVICE_TABS: PlatformServiceTab[] = [
  { slug: "index", label: "管理" },
];

export function platformTabsForService(code: string): PlatformServiceTab[] {
  const tabs = PLATFORM_SERVICE_TABS[code.toLowerCase()];
  return tabs ?? PLATFORM_UNKNOWN_SERVICE_TABS;
}
