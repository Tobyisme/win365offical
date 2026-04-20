"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { useLiffAuth } from "../(liff)/components/AuthContext";

const TOP_NAV = [
  { key: "home", label: "主頁", href: "/" },
  { key: "about", label: "介紹", href: "/about" },
  { key: "me", label: "個人", href: "/me" },
];

function isNavActive(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}

export default function Header() {
  const [menuOpen, setMenuOpen] = useState(false);
  const pathname = usePathname() ?? "/";
  const { state, user, me, loginWithLine, logout } = useLiffAuth();

  const authed = state === "authed-bound" || state === "authed-unbound";
  const agentLabel = me?.agent_line_code ?? me?.agent_line_name ?? "";
  const displayName = user?.display_name ?? "";

  return (
    <header className="sticky top-0 z-40 bg-background/80 backdrop-blur-xl border-b border-[var(--border)] pt-[env(safe-area-inset-top)]">
      <div className="relative mx-auto flex h-16 max-w-[1600px] items-center gap-3 px-4 sm:px-6 lg:px-8">
        {/* Logo */}
        <Link href="/" className="flex items-center shrink-0">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/logo-full.png"
            alt="Win365"
            className="h-10 w-auto object-contain sm:h-11"
          />
        </Link>

        {/* Desktop top nav — absolutely centered so logo / right controls don't shift it */}
        <nav
          aria-label="主導覽"
          className="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 hidden lg:flex items-center justify-center gap-1"
        >
          {TOP_NAV.map((it) => {
            const active = isNavActive(pathname, it.href);
            return (
              <Link
                key={it.key}
                href={it.href}
                className={[
                  "pointer-events-auto relative flex h-10 items-center rounded-xl px-4 text-sm font-bold transition-colors",
                  active
                    ? "bg-surface-2 text-foreground"
                    : "text-muted hover:text-foreground hover:bg-surface-2",
                ].join(" ")}
              >
                {it.label}
                {active && (
                  <span className="absolute inset-x-4 -bottom-[13px] h-0.5 rounded-full bg-accent" />
                )}
              </Link>
            );
          })}
        </nav>

        <div className="flex-1" />

        {/* Language */}
        <button className="hidden sm:inline-flex h-10 items-center gap-1.5 rounded-xl bg-surface-2 px-3 text-sm font-bold text-foreground hover:bg-surface-3 transition-colors">
          <svg
            className="size-4"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            <circle cx="12" cy="12" r="10" />
            <path d="M2 12h20" />
            <path d="M12 2a15 15 0 0 1 0 20M12 2a15 15 0 0 0 0 20" />
          </svg>
          繁中
        </button>

        {/* Auth */}
        {state === "loading" ? (
          <div className="h-10 w-24 rounded-xl bg-surface-2 animate-pulse" />
        ) : authed ? (
          <div className="relative">
            <button
              type="button"
              onClick={() => setMenuOpen((v) => !v)}
              className="flex h-10 items-center gap-2.5 rounded-xl bg-surface-2 px-2.5 pr-3 hover:bg-surface-3 transition-colors"
            >
              {user?.picture_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={user.picture_url}
                  alt={displayName || "user"}
                  className="size-7 rounded-lg object-cover"
                />
              ) : (
                <div className="grid size-7 place-items-center rounded-lg bg-accent text-white font-black text-xs">
                  {(displayName || "U").slice(0, 1).toUpperCase()}
                </div>
              )}
              <div className="flex flex-col leading-tight items-start">
                <span className="text-[13px] font-bold text-foreground max-w-[120px] truncate">
                  {displayName || "LINE 用戶"}
                </span>
                {agentLabel ? (
                  <span className="text-[10px] font-bold tracking-[0.15em] text-muted">
                    {agentLabel}
                  </span>
                ) : (
                  <span className="text-[10px] font-bold tracking-[0.15em] text-muted-2">
                    未綁定
                  </span>
                )}
              </div>
            </button>
            {menuOpen && (
              <>
                <button
                  type="button"
                  aria-label="close menu"
                  onClick={() => setMenuOpen(false)}
                  className="fixed inset-0 z-30 cursor-default"
                />
                <div className="absolute right-0 top-full z-40 mt-2 w-40 rounded-xl bg-surface-2 shadow-[0_20px_60px_-20px_rgba(0,0,0,0.7)]">
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      logout();
                    }}
                    className="block w-full rounded-xl px-4 py-3 text-left text-sm font-bold text-muted hover:bg-surface-3 hover:text-foreground transition-colors"
                  >
                    登出
                  </button>
                </div>
              </>
            )}
          </div>
        ) : (
          <>
            <button
              onClick={() => void loginWithLine()}
              className="h-10 rounded-xl bg-surface-2 px-4 text-sm font-bold text-foreground hover:bg-surface-3 transition-colors"
            >
              登入 LINE
            </button>
            <button
              onClick={() => void loginWithLine()}
              className="h-10 rounded-xl bg-accent px-4 text-sm font-bold text-white hover:bg-accent-2 shadow-[0_4px_12px_-2px_var(--accent-glow)] transition-colors"
            >
              註冊
            </button>
          </>
        )}
      </div>
    </header>
  );
}
