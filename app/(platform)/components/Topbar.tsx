"use client";

import { usePathname } from "next/navigation";
import { useState } from "react";
import { usePlatformAuth } from "./AuthContext";

// Top bar with breadcrumb + user menu.

const LABELS: Record<string, string> = {
  platform: "平台",
  "agent-lines": "代理線管理",
  services: "服務目錄",
  entitlements: "授權設定",
  admins: "管理員帳號",
  users: "用戶管理",
  audit: "使用紀錄",
};

function useBreadcrumb(pathname: string): string[] {
  const segments = pathname.split("/").filter(Boolean);
  if (segments.length === 0) return ["平台"];
  if (segments.length === 1 && segments[0] === "platform") return ["平台", "儀表板"];
  return segments.map((seg) => LABELS[seg] ?? seg);
}

type TopbarProps = {
  onMenuClick?: () => void;
};

export default function Topbar({ onMenuClick }: TopbarProps) {
  const pathname = usePathname();
  const { admin, logout } = usePlatformAuth();
  const [menuOpen, setMenuOpen] = useState(false);

  const crumbs = useBreadcrumb(pathname);
  const username = admin?.username ?? null;
  const displayName = admin?.display_name ?? username;

  // On very narrow screens only the last breadcrumb is useful; hide the
  // parent segments so the row doesn't wrap or push the user menu off screen.
  const leading = crumbs.slice(0, -1);
  const trailing = crumbs[crumbs.length - 1];

  return (
    <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-2 border-b border-zinc-200 bg-white px-3 sm:px-6">
      <div className="flex min-w-0 items-center gap-2">
        {/* Hamburger — only visible below md, where the sidebar is collapsed. */}
        {onMenuClick && (
          <button
            type="button"
            onClick={onMenuClick}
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
        )}

        <div className="flex min-w-0 items-center gap-2 text-sm">
          {leading.map((crumb, i) => (
            <span key={i} className="hidden items-center gap-2 sm:flex">
              {i > 0 && <span className="text-zinc-400">/</span>}
              <span className="text-zinc-500">{crumb}</span>
            </span>
          ))}
          {leading.length > 0 && (
            <span className="hidden text-zinc-400 sm:inline">/</span>
          )}
          <span className="truncate font-semibold text-zinc-900">{trailing}</span>
        </div>
      </div>

      <div className="relative shrink-0">
        <button
          type="button"
          onClick={() => setMenuOpen((v) => !v)}
          className="inline-flex h-9 items-center gap-2 rounded-md border border-zinc-200 bg-white px-2 text-xs font-medium text-zinc-700 hover:bg-zinc-50 transition-colors sm:px-3"
        >
          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-zinc-900 text-[10px] font-semibold text-white">
            {displayName?.[0]?.toUpperCase() ?? username?.[0]?.toUpperCase() ?? "A"}
          </span>
          <span className="hidden max-w-[160px] truncate sm:inline">
            {displayName ?? username ?? "未登入"}
          </span>
          <span className="text-zinc-400">▾</span>
        </button>

        {menuOpen && (
          <div className="absolute right-0 mt-2 w-52 overflow-hidden rounded-md border border-zinc-200 bg-white shadow-lg">
            <div className="border-b border-zinc-200 px-4 py-2 text-[10px] font-medium uppercase tracking-wider text-zinc-500">
              已登入帳號
            </div>
            <div className="px-4 py-2 text-xs text-zinc-700">{username ?? "-"}</div>
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                logout();
              }}
              className="w-full border-t border-zinc-200 px-4 py-2.5 text-left text-xs font-medium text-red-600 hover:bg-red-50 hover:text-red-700 transition-colors"
            >
              登出
            </button>
          </div>
        )}
      </div>
    </header>
  );
}
