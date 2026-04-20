"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { apiFetch, ApiError } from "@/app/lib/api";
import type { AgentAdminServiceSummary } from "@/app/lib/types";
import { useAgentAuth } from "./AuthContext";
import AgentLoginModal from "./AgentLoginModal";
import { tabsForService } from "../lib/service-tabs";

// Top-level sidebar items that are always present. The admin-proxy "管理服務"
// section is appended dynamically after /api/agent/me/services returns a
// non-empty list — see the useEffect below.
const CORE_NAV_ITEMS: { href: string; label: string }[] = [
  { href: "/agent", label: "儀表板" },
  { href: "/agent/users", label: "用戶管理" },
  { href: "/agent/messages", label: "訊息發送" },
  { href: "/agent/audit", label: "使用紀錄" },
];

// Stable key used to store (and infer) the "管理服務" collapse state. Kept as
// a module constant so we don't accidentally diverge between reads and writes.
const MANAGED_SERVICES_GROUP_KEY = "managed-services";

// isPathActive centralises the "is this href active?" check used by both the
// sidebar and the mobile strip. We special-case /agent (the dashboard index)
// because pathname.startsWith("/agent") would light up for EVERY agent page.
function isPathActive(pathname: string, href: string): boolean {
  if (href === "/agent") return pathname === "/agent";
  return pathname === href || pathname.startsWith(`${href}/`);
}

export default function AgentShell({ children }: { children: React.ReactNode }) {
  const { isAuthed, admin, agentCode, booting, logout } = useAgentAuth();
  const pathname = usePathname();

  // Admin-proxy services (the "管理服務" section). Null while loading; empty
  // array means "no grants" — we hide the entire section in that case so the
  // sidebar doesn't sprout a dangling header.
  const [adminServices, setAdminServices] = useState<
    AgentAdminServiceSummary[] | null
  >(null);

  // Collapsed/expanded state for every group entry in the sidebar. The initial
  // state is derived from the current route so a deep-link to e.g.
  // /agent/services/sportbot/codes lands with the relevant groups already open.
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  const displayUsername = admin?.username ?? null;
  const displayCode = agentCode ?? "—";

  // Fetch the admin-proxy service list once per authenticated session. Uses
  // the shared apiFetch client so cookie-based auth + refresh-retry behave
  // exactly like the rest of the agent console. Errors are swallowed with a
  // console warning — the sidebar degrades gracefully to the core nav rather
  // than blocking the whole shell behind a network failure.
  useEffect(() => {
    if (!isAuthed || !agentCode) {
      setAdminServices(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await apiFetch<{ services: AgentAdminServiceSummary[] }>(
          "/api/agent/me/services",
          { agentCode },
        );
        if (!cancelled) {
          setAdminServices(res.services ?? []);
        }
      } catch (err) {
        if (cancelled) return;
        // 401 here is already handled by apiFetch's refresh loop; anything
        // that escapes means the cookie really is dead or the endpoint is
        // unreachable. Log once so ops can spot backend regressions.
        if (!(err instanceof ApiError)) {
          console.warn("load admin-proxy services failed", err);
        }
        setAdminServices([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isAuthed, agentCode]);

  // Seed the expansion state from the current route. We run this every time
  // the path changes so browser back/forward into a deep service tab re-opens
  // the groups that contain it. We DON'T reset unrelated groups the user may
  // have toggled manually — we only ever turn groups on, never off.
  useEffect(() => {
    setExpanded((prev) => {
      const next = { ...prev };
      if (pathname.startsWith("/agent/services")) {
        next[MANAGED_SERVICES_GROUP_KEY] = true;
        // Extract the service code from /agent/services/{code}/... and mark
        // it open too. Split safely — a bare /agent/services shouldn't crash.
        const parts = pathname.split("/").filter(Boolean);
        // parts = ["agent", "services", code?, tab?]
        const code = parts[2];
        if (code) next[`service:${code}`] = true;
      }
      return next;
    });
  }, [pathname]);

  const toggleGroup = useCallback((key: string) => {
    setExpanded((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);

  // Pre-sort services by sort_order then name for a stable sidebar. Returned
  // server-side order would be fine too — the extra defensive sort guards
  // against a future backend change that forgets the ORDER BY clause.
  const sortedAdminServices = useMemo(() => {
    if (!adminServices) return [];
    return [...adminServices].sort((a, b) => {
      if (a.sort_order !== b.sort_order) return a.sort_order - b.sort_order;
      return a.name.localeCompare(b.name);
    });
  }, [adminServices]);

  const showManagedServicesGroup = sortedAdminServices.length > 0;

  // The mobile strip keeps the flat navigation of the original shell — the
  // collapsible tree is a poor fit on a single-row horizontal scroller. We
  // still inject a "管理服務" entry that deep-links to the first available
  // service tab so users on narrow viewports can reach them.
  const mobileExtraItems = useMemo(() => {
    if (!showManagedServicesGroup) return [];
    return sortedAdminServices.map((svc) => {
      const tabs = tabsForService(svc.code);
      const first = tabs[0];
      return {
        href: `/agent/services/${svc.code}/${first.slug}`,
        label: svc.name,
      };
    });
  }, [showManagedServicesGroup, sortedAdminServices]);

  return (
    <div className="flex min-h-screen bg-zinc-50 text-zinc-900">
      {/* Sidebar */}
      <aside className="hidden w-60 shrink-0 flex-col border-r border-zinc-200 bg-white lg:flex">
        <div className="flex h-14 items-center gap-2 border-b border-zinc-200 px-5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo.png" alt="Win365" className="h-8 w-8 object-contain" />
          <div className="leading-tight">
            <div className="text-sm font-semibold text-zinc-900">Win365</div>
            <div className="text-[10px] font-medium uppercase tracking-wider text-zinc-500">
              Agent Console
            </div>
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4">
          <ul className="space-y-1">
            {CORE_NAV_ITEMS.map((item) => {
              const active = isPathActive(pathname, item.href);
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    className={sidebarLinkClasses(active)}
                  >
                    <span>{item.label}</span>
                  </Link>
                </li>
              );
            })}

            {showManagedServicesGroup && (
              <li className="pt-3">
                <CollapsibleGroup
                  label="管理服務"
                  expanded={!!expanded[MANAGED_SERVICES_GROUP_KEY]}
                  onToggle={() => toggleGroup(MANAGED_SERVICES_GROUP_KEY)}
                  active={pathname.startsWith("/agent/services")}
                >
                  <ul className="mt-1 space-y-1 border-l border-zinc-200 pl-3">
                    {sortedAdminServices.map((svc) => {
                      const tabs = tabsForService(svc.code);
                      const groupKey = `service:${svc.code}`;
                      const basePath = `/agent/services/${svc.code}`;
                      const groupActive = pathname.startsWith(`${basePath}/`);
                      return (
                        <li key={svc.id}>
                          <CollapsibleGroup
                            label={svc.name}
                            expanded={!!expanded[groupKey]}
                            onToggle={() => toggleGroup(groupKey)}
                            active={groupActive}
                            dense
                          >
                            <ul className="mt-1 space-y-0.5 border-l border-zinc-200 pl-3">
                              {tabs.map((tab) => {
                                const href = `${basePath}/${tab.slug}`;
                                const tabActive = isPathActive(pathname, href);
                                return (
                                  <li key={tab.slug}>
                                    <Link
                                      href={href}
                                      className={sidebarLinkClasses(
                                        tabActive,
                                        { dense: true },
                                      )}
                                    >
                                      <span>{tab.label}</span>
                                    </Link>
                                  </li>
                                );
                              })}
                            </ul>
                          </CollapsibleGroup>
                        </li>
                      );
                    })}
                  </ul>
                </CollapsibleGroup>
              </li>
            )}
          </ul>
        </nav>

        <div className="border-t border-zinc-200 px-4 py-3 text-[11px] text-zinc-500">
          v0.1 · Agent Line
        </div>
      </aside>

      {/* Main column */}
      <div className="flex flex-1 min-w-0 flex-col">
        {/* Top bar */}
        <header className="sticky top-0 z-30 h-14 border-b border-zinc-200 bg-white px-3 sm:px-6 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-zinc-100 text-xs font-semibold text-zinc-700">
              {displayCode.slice(0, 2)}
            </div>
            <div className="leading-tight min-w-0">
              <div className="truncate text-sm font-semibold text-zinc-900">
                代理線 {displayCode}
              </div>
              <div className="truncate text-[11px] text-zinc-500">
                {admin?.display_name ?? "Agent Console"}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            {isAuthed && (
              <>
                <div className="hidden text-right md:block">
                  <div className="text-[11px] text-zinc-500">已登入</div>
                  <div className="text-xs text-zinc-900">
                    {displayUsername ?? "—"}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={logout}
                  className="inline-flex items-center justify-center gap-2 h-9 px-3 rounded-md border border-zinc-200 bg-white text-xs font-medium text-zinc-700 hover:bg-zinc-100 transition-colors sm:h-8"
                >
                  登出
                </button>
              </>
            )}
          </div>
        </header>

        {/* Mobile nav strip */}
        <div className="flex gap-1 overflow-x-auto border-b border-zinc-200 bg-white px-3 py-2 no-scrollbar lg:hidden">
          {CORE_NAV_ITEMS.map((item) => {
            const active = isPathActive(pathname, item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={mobileNavClasses(active)}
              >
                {item.label}
              </Link>
            );
          })}
          {mobileExtraItems.map((item) => {
            const active = pathname.startsWith(
              item.href.split("/").slice(0, 4).join("/"),
            );
            return (
              <Link
                key={item.href}
                href={item.href}
                className={mobileNavClasses(active)}
              >
                {item.label}
              </Link>
            );
          })}
        </div>

        <main className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
          {booting ? (
            <div className="flex h-full items-center justify-center text-sm text-zinc-500">
              處理中...
            </div>
          ) : (
            children
          )}
        </main>
      </div>

      {!booting && !isAuthed && <AgentLoginModal />}
    </div>
  );
}

// ---- Presentation helpers --------------------------------------------------

// sidebarLinkClasses centralises the active/hover styling for every link in
// the sidebar tree so the nested rows stay visually consistent with the
// top-level rows. `dense` shrinks the padding for sub-tab rows so the tree
// doesn't sprawl vertically.
function sidebarLinkClasses(
  active: boolean,
  opts: { dense?: boolean } = {},
): string {
  const base = opts.dense
    ? "flex items-center gap-3 px-3 py-1.5 rounded-md text-[13px] font-medium transition-colors"
    : "flex items-center gap-3 px-3 py-2 rounded-md text-sm font-medium transition-colors";
  const state = active
    ? "bg-zinc-100 text-zinc-900"
    : "text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900";
  return `${base} ${state}`;
}

// mobileNavClasses mirrors the pre-existing mobile strip styling so the
// horizontal scroller keeps its current look; we just reuse it for both core
// and injected items.
function mobileNavClasses(active: boolean): string {
  const base =
    "whitespace-nowrap rounded-md px-3 py-2 text-sm font-medium transition-colors sm:py-1.5 sm:text-xs";
  const state = active
    ? "bg-zinc-100 text-zinc-900"
    : "text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900";
  return `${base} ${state}`;
}

// CollapsibleGroup renders a sidebar section whose children slide down when
// expanded. The chevron flips with a small rotation; we deliberately avoid a
// height-animation library (max-height + transition is brittle for nested
// groups with variable content heights, and React's layout effects make the
// perceived flicker worse than just toggling visibility). `dense` reuses the
// same smaller typography as a sub-tab row so nested groups don't look
// heavier than the tabs underneath them.
function CollapsibleGroup({
  label,
  expanded,
  onToggle,
  active,
  dense,
  children,
}: {
  label: string;
  expanded: boolean;
  onToggle: () => void;
  active: boolean;
  dense?: boolean;
  children: React.ReactNode;
}) {
  const base = dense
    ? "flex w-full items-center justify-between gap-3 px-3 py-1.5 rounded-md text-[13px] font-medium transition-colors"
    : "flex w-full items-center justify-between gap-3 px-3 py-2 rounded-md text-sm font-medium transition-colors";
  const state = active
    ? "bg-zinc-100 text-zinc-900"
    : "text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900";

  return (
    <>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        className={`${base} ${state}`}
      >
        <span className="truncate">{label}</span>
        <Chevron expanded={expanded} />
      </button>
      {expanded && children}
    </>
  );
}

function Chevron({ expanded }: { expanded: boolean }) {
  // Inline SVG so we don't pull a new icon dependency for a single chevron.
  // rotate-90 gives the "expanded" state visually without animation machinery.
  return (
    <svg
      viewBox="0 0 20 20"
      fill="currentColor"
      aria-hidden="true"
      className={[
        "h-3.5 w-3.5 shrink-0 transition-transform",
        expanded ? "rotate-90" : "",
      ].join(" ")}
    >
      <path
        fillRule="evenodd"
        d="M7.21 14.77a.75.75 0 0 1 0-1.06L10.94 10 7.21 6.29a.75.75 0 1 1 1.06-1.06l4.25 4.25a.75.75 0 0 1 0 1.06l-4.25 4.25a.75.75 0 0 1-1.06 0z"
        clipRule="evenodd"
      />
    </svg>
  );
}
