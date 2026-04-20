"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAgentAuth } from "./AuthContext";
import AgentLoginModal from "./AgentLoginModal";

const NAV_ITEMS = [
  { href: "/agent", label: "儀表板" },
  { href: "/agent/users", label: "用戶管理" },
  { href: "/agent/messages", label: "訊息發送" },
  { href: "/agent/audit", label: "使用紀錄" },
];

export default function AgentShell({ children }: { children: React.ReactNode }) {
  const { isAuthed, admin, agentCode, booting, logout } = useAgentAuth();
  const pathname = usePathname();

  const displayUsername = admin?.username ?? null;
  const displayCode = agentCode ?? "—";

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
            {NAV_ITEMS.map((item) => {
              const isActive =
                item.href === "/agent"
                  ? pathname === "/agent"
                  : pathname.startsWith(item.href);
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    className={[
                      "flex items-center gap-3 px-3 py-2 rounded-md text-sm font-medium transition-colors",
                      isActive
                        ? "bg-zinc-100 text-zinc-900"
                        : "text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900",
                    ].join(" ")}
                  >
                    <span>{item.label}</span>
                  </Link>
                </li>
              );
            })}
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
          {NAV_ITEMS.map((item) => {
            const isActive =
              item.href === "/agent"
                ? pathname === "/agent"
                : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={[
                  "whitespace-nowrap rounded-md px-3 py-2 text-sm font-medium transition-colors sm:py-1.5 sm:text-xs",
                  isActive
                    ? "bg-zinc-100 text-zinc-900"
                    : "text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900",
                ].join(" ")}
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
