"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

// Left vertical nav for the platform back-office.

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

export default function Sidebar() {
  const pathname = usePathname();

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
              : pathname.startsWith(item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              className={
                active
                  ? "flex items-center gap-3 rounded-md bg-zinc-100 px-3 py-2 text-sm font-medium text-zinc-900 transition-colors"
                  : "flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900 transition-colors"
              }
            >
              <span
                className={
                  active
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
      </nav>
    </aside>
  );
}
