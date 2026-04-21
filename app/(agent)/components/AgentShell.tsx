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

// isPathActive centralises the "is this href active?" check used by the
// sidebar links. /agent (the dashboard index) is special-cased because
// pathname.startsWith("/agent") would light up for EVERY agent page.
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

  // Collapsed/expanded state per group. `undefined` means "never toggled" and
  // is treated as expanded by `isOpen`, so groups default-open until the user
  // explicitly collapses one.
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  // Mobile drawer visibility. Desktop (md+) renders the sidebar inline and
  // ignores this.
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const displayUsername = admin?.username ?? null;
  const displayCode = agentCode ?? "—";

  // Fetch the admin-proxy service list once per authenticated session.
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

  // Seed the expansion state from the current route. We only ever turn groups
  // on (never off) so user toggles are preserved across navigation.
  useEffect(() => {
    setExpanded((prev) => {
      const next = { ...prev };
      if (pathname.startsWith("/agent/services")) {
        next[MANAGED_SERVICES_GROUP_KEY] = true;
        const parts = pathname.split("/").filter(Boolean);
        const code = parts[2];
        if (code) next[`service:${code}`] = true;
      }
      return next;
    });
  }, [pathname]);

  // Auto-close the mobile drawer whenever the route changes so a tap on a
  // nav link doesn't leave the sheet hanging.
  useEffect(() => {
    setSidebarOpen(false);
  }, [pathname]);

  // Lock body scroll while the drawer is open on mobile.
  useEffect(() => {
    if (typeof document === "undefined") return;
    if (sidebarOpen) {
      const prev = document.body.style.overflow;
      document.body.style.overflow = "hidden";
      return () => {
        document.body.style.overflow = prev;
      };
    }
  }, [sidebarOpen]);

  // Default-expanded: undefined means "never toggled" → show open. Only an
  // explicit false (user collapsed) keeps a group closed.
  const isOpen = useCallback(
    (key: string) => expanded[key] !== false,
    [expanded],
  );

  const toggleGroup = useCallback((key: string) => {
    setExpanded((prev) => ({ ...prev, [key]: prev[key] === false }));
  }, []);

  const sortedAdminServices = useMemo(() => {
    if (!adminServices) return [];
    return [...adminServices].sort((a, b) => {
      if (a.sort_order !== b.sort_order) return a.sort_order - b.sort_order;
      return a.name.localeCompare(b.name);
    });
  }, [adminServices]);

  const showManagedServicesGroup = sortedAdminServices.length > 0;

  return (
    <div className="flex min-h-screen bg-zinc-50 text-zinc-900">
      {/* Mobile backdrop — only visible when the drawer is open. Tapping it
          closes the drawer so the user doesn't have to hunt for a close button. */}
      {sidebarOpen && (
        <button
          type="button"
          aria-label="關閉選單"
          onClick={() => setSidebarOpen(false)}
          className="fixed inset-0 z-40 bg-black/40 backdrop-blur-sm md:hidden"
        />
      )}

      {/* Sidebar wrapper: fixed drawer on mobile, sticky column on md+.
          `[&>aside]:!flex` forces the inner aside (hidden by default below
          md via its own class) to render while we slide it in. */}
      <div
        className={[
          "fixed inset-y-0 left-0 z-50 transition-transform duration-200 ease-out",
          "md:sticky md:top-0 md:z-auto md:h-screen md:translate-x-0 md:self-start md:transition-none",
          "[&>aside]:!flex",
          sidebarOpen ? "translate-x-0" : "-translate-x-full",
        ].join(" ")}
      >
        <aside className="hidden h-screen w-60 shrink-0 flex-col border-r border-zinc-200 bg-white md:flex">
          <div className="flex h-14 items-center gap-2 border-b border-zinc-200 px-5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/logo.png"
              alt="Win365"
              className="h-8 w-8 object-contain"
            />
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
                    expanded={isOpen(MANAGED_SERVICES_GROUP_KEY)}
                    onToggle={() => toggleGroup(MANAGED_SERVICES_GROUP_KEY)}
                    active={pathname.startsWith("/agent/services")}
                  >
                    <ul className="mt-1 space-y-1 border-l border-zinc-200 pl-3">
                      {sortedAdminServices.map((svc) => {
                        const tabs = tabsForService(svc.code);
                        const groupKey = `service:${svc.code}`;
                        const basePath = `/agent/services/${svc.code}`;
                        const groupActive = pathname.startsWith(
                          `${basePath}/`,
                        );
                        return (
                          <li key={svc.id}>
                            <CollapsibleGroup
                              label={svc.name}
                              expanded={isOpen(groupKey)}
                              onToggle={() => toggleGroup(groupKey)}
                              active={groupActive}
                              dense
                            >
                              <ul className="mt-1 space-y-0.5 border-l border-zinc-200 pl-3">
                                {tabs.map((tab) => {
                                  const href = `${basePath}/${tab.slug}`;
                                  const tabActive = isPathActive(
                                    pathname,
                                    href,
                                  );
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
      </div>

      {/* Main column */}
      <div className="flex flex-1 min-w-0 flex-col">
        {/* Top bar */}
        <header className="sticky top-0 z-30 h-14 border-b border-zinc-200 bg-white px-3 sm:px-6 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            {/* Hamburger — visible below md, where the drawer replaces the
                inline sidebar. */}
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              aria-label="開啟選單"
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-zinc-700 hover:bg-zinc-100 md:hidden"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="h-5 w-5"
                aria-hidden
              >
                <line x1="4" y1="6" x2="20" y2="6" />
                <line x1="4" y1="12" x2="20" y2="12" />
                <line x1="4" y1="18" x2="20" y2="18" />
              </svg>
            </button>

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
