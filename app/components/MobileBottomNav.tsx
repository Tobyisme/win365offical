"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

type Item = {
  key: string;
  label: string;
  href: string;
  icon: React.ReactNode;
};

const iconProps = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.8,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  className: "size-[26px]",
};

const items: Item[] = [
  {
    key: "home",
    label: "主頁",
    href: "/",
    icon: (
      <svg {...iconProps}>
        <path d="M3 10.5 12 3l9 7.5V21a1 1 0 0 1-1 1h-5v-7h-6v7H4a1 1 0 0 1-1-1z" />
      </svg>
    ),
  },
  {
    key: "about",
    label: "介紹",
    href: "/about",
    icon: (
      <svg {...iconProps}>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 8h.01" />
        <path d="M11 12h1v4h1" />
      </svg>
    ),
  },
  {
    key: "me",
    label: "個人",
    href: "/me",
    icon: (
      <svg {...iconProps}>
        <circle cx="12" cy="8" r="4" />
        <path d="M4 21a8 8 0 0 1 16 0" />
      </svg>
    ),
  },
];

function isActive(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}

export default function MobileBottomNav() {
  const pathname = usePathname() ?? "/";
  return (
    <nav
      aria-label="底部導覽"
      className="fixed inset-x-0 bottom-0 z-40 lg:hidden border-t border-[var(--border)] bg-background/90 backdrop-blur-xl"
    >
      <ul className="mx-auto flex max-w-[640px] items-stretch justify-around px-2 pt-1 pb-[max(0.25rem,env(safe-area-inset-bottom))]">
        {items.map((it) => {
          const active = isActive(pathname, it.href);
          return (
            <li key={it.key} className="flex-1">
              <Link
                href={it.href}
                className={[
                  "relative flex h-full w-full flex-col items-center justify-center gap-0.5 py-1 text-[10px] font-medium leading-none transition-colors",
                  active
                    ? "text-accent"
                    : "text-muted hover:text-foreground",
                ].join(" ")}
              >
                <span className="grid place-items-center">
                  {it.icon}
                </span>
                <span>{it.label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
