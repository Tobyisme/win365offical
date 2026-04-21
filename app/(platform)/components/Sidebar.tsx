"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";

import { apiFetch } from "@/app/lib/api";
import type { CursorList, Service } from "@/app/lib/types";

import { usePlatformAuth } from "./AuthContext";
import { platformTabsForService } from "../lib/service-tabs";

// Left vertical nav for the platform back-office. The "服務後台" section is
// populated dynamically from /api/v1/admin/services, filtered down to entries
// with `has_agent_admin=true` that aren't soft-deleted — i.e. the same
// services the agent sidebar surfaces, but routed through the super-admin
// proxy (`/api/platform/...`) so the upstream sees data across all lines.

type NavItem = {
  href: string;
  label: string;
  icon: string;
};

const NAV: NavItem[] = [
  { href: "/platform", label: "儀表板", icon: "▨" },
  { href: "/platform/agent-lines", label: "代理線管理", icon: "◇" },
  { href: "/platform/services", label: "服務目錄", icon: "◈" },
  { href: "/platform/banners", label: "Banner 廣告", icon: "▤" },
  { href: "/platform/entitlements", label: "授權設定", icon: "✓" },
  { href: "/platform/admins", label: "管理員帳號", icon: "◎" },
  { href: "/platform/users", label: "用戶管理", icon: "◈" },
  { href: "/platform/audit", label: "使用紀錄", icon: "☰" },
  { href: "/platform/audit-actions", label: "操作稽核", icon: "⚑" },
];

const SERVICES_GROUP_KEY = "platform-services";

export default function Sidebar() {
  const pathname = usePathname();
  const { isAuthed, token } = usePlatformAuth();

  // Services surfaced under "服務後台". Null while loading; empty array = no
  // admin-proxy-capable services, which hides the section entirely.
  const [services, setServices] = useState<Service[] | null>(null);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (!isAuthed) {
      setServices(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await apiFetch<CursorList<Service>>(
          "/api/v1/admin/services?limit=200",
          { token },
        );
        if (cancelled) return;
        const filtered = (res.data ?? []).filter(
          (s) => s.has_agent_admin && s.enabled && !s.deleted_at,
        );
        setServices(filtered);
      } catch {
        if (!cancelled) setServices([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isAuthed, token]);

  // Auto-open the relevant groups when the route lands on a service tab.
  // Explicitly re-opens both the parent and the nested service group so a
  // user who collapsed them before clicking a deep link still sees the
  // active tab highlighted in context.
  useEffect(() => {
    setExpanded((prev) => {
      const next = { ...prev };
      if (pathname.startsWith("/platform/services/")) {
        next[SERVICES_GROUP_KEY] = true;
        const parts = pathname.split("/").filter(Boolean);
        // parts = ["platform", "services", code?, tab?]
        const code = parts[2];
        if (code) next[`service:${code}`] = true;
      }
      return next;
    });
  }, [pathname]);

  // Default-expanded: undefined in `expanded` means "never toggled" → show
  // open. Only an explicit `false` (user collapsed) keeps a group closed.
  const isOpen = useCallback(
    (key: string) => expanded[key] !== false,
    [expanded],
  );

  const toggleGroup = useCallback((key: string) => {
    setExpanded((prev) => ({ ...prev, [key]: prev[key] === false }));
  }, []);

  const sortedServices = useMemo(() => {
    if (!services) return [];
    return [...services].sort((a, b) => {
      if (a.sort_order !== b.sort_order) return a.sort_order - b.sort_order;
      return a.name.localeCompare(b.name);
    });
  }, [services]);

  const showServicesGroup = sortedServices.length > 0;

  return (
    <aside className="hidden h-screen w-60 shrink-0 flex-col border-r border-zinc-200 bg-white md:flex">
      <div className="flex h-14 items-center gap-2 border-b border-zinc-200 px-5">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logo.png" alt="Win365" className="h-8 w-8 object-contain" />
        <div className="leading-tight">
          <div className="text-sm font-semibold text-zinc-900">Win365</div>
          <div className="text-[10px] font-medium uppercase tracking-wider text-zinc-500">
            Platform Admin
          </div>
        </div>
      </div>

      <nav className="flex-1 space-y-0.5 overflow-y-auto p-3">
        {NAV.map((item) => {
          const active =
            item.href === "/platform"
              ? pathname === "/platform"
              : pathname === item.href ||
                pathname.startsWith(`${item.href}/`);
          // "服務目錄" (/platform/services) shouldn't light up when the user
          // is inside /platform/services/{code}/{tab} — that's handled by the
          // 服務後台 group below.
          const isServicesCatalog = item.href === "/platform/services";
          const suppressActive =
            isServicesCatalog && pathname.startsWith("/platform/services/");
          const finalActive = active && !suppressActive;
          return (
            <Link
              key={item.href}
              href={item.href}
              className={
                finalActive
                  ? "flex items-center gap-3 rounded-md bg-zinc-100 px-3 py-2 text-sm font-medium text-zinc-900 transition-colors"
                  : "flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900 transition-colors"
              }
            >
              <span
                className={
                  finalActive
                    ? "w-4 text-center text-sm text-zinc-700"
                    : "w-4 text-center text-sm text-zinc-400"
                }
              >
                {item.icon}
              </span>
              <span>{item.label}</span>
            </Link>
          );
        })}

        {showServicesGroup && (
          <div className="pt-3">
            <CollapsibleGroup
              label="服務後台"
              icon="⚙"
              expanded={isOpen(SERVICES_GROUP_KEY)}
              onToggle={() => toggleGroup(SERVICES_GROUP_KEY)}
              active={pathname.startsWith("/platform/services/")}
            >
              <ul className="mt-1 space-y-0.5 border-l border-zinc-200 pl-3">
                {sortedServices.map((svc) => {
                  const tabs = platformTabsForService(svc.code);
                  const groupKey = `service:${svc.code}`;
                  const basePath = `/platform/services/${svc.code}`;
                  const groupActive = pathname.startsWith(`${basePath}/`);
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
                            const tabActive =
                              pathname === href ||
                              pathname.startsWith(`${href}/`);
                            return (
                              <li key={tab.slug}>
                                <Link
                                  href={href}
                                  className={
                                    tabActive
                                      ? "flex items-center gap-3 rounded-md bg-zinc-100 px-3 py-1.5 text-[13px] font-medium text-zinc-900 transition-colors"
                                      : "flex items-center gap-3 rounded-md px-3 py-1.5 text-[13px] font-medium text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900 transition-colors"
                                  }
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
          </div>
        )}
      </nav>
    </aside>
  );
}

function CollapsibleGroup({
  label,
  icon,
  expanded,
  onToggle,
  active,
  dense,
  children,
}: {
  label: string;
  icon?: string;
  expanded: boolean;
  onToggle: () => void;
  active: boolean;
  dense?: boolean;
  children: React.ReactNode;
}) {
  const base = dense
    ? "flex w-full items-center justify-between gap-3 rounded-md px-3 py-1.5 text-[13px] font-medium transition-colors"
    : "flex w-full items-center justify-between gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors";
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
        <span className="flex items-center gap-3">
          {icon && (
            <span
              className={
                active
                  ? "w-4 text-center text-sm text-zinc-700"
                  : "w-4 text-center text-sm text-zinc-400"
              }
            >
              {icon}
            </span>
          )}
          <span className="truncate">{label}</span>
        </span>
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
