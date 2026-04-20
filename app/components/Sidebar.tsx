const iconWrap = (path: React.ReactNode) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    className="size-[18px]"
  >
    {path}
  </svg>
);

const mainNav = [
  {
    label: "首頁",
    active: true,
    icon: iconWrap(
      <>
        <path d="M3 10.5 12 3l9 7.5V21a1 1 0 0 1-1 1h-5v-7h-6v7H4a1 1 0 0 1-1-1z" />
      </>
    ),
  },
  {
    label: "熱門推薦",
    active: false,
    icon: iconWrap(
      <>
        <path d="M12 2s4 4 4 8a4 4 0 1 1-8 0c0-2 1-3 1-3" />
        <path d="M8 14a4 4 0 1 0 8 0" />
      </>
    ),
  },
  {
    label: "最新上架",
    active: false,
    icon: iconWrap(
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v5l3 2" />
      </>
    ),
  },
];

const categoryNav = [
  {
    label: "電子遊戲",
    color: "#00F5A0",
    icon: iconWrap(
      <>
        <rect x="3" y="5" width="18" height="14" rx="2" />
        <path d="M7 9h2M7 13h2M13 9h4M13 13h4" />
      </>
    ),
  },
  {
    label: "真人娛樂",
    color: "#F87171",
    icon: iconWrap(
      <>
        <circle cx="12" cy="12" r="9" />
        <circle cx="12" cy="9" r="2" />
        <path d="M6 19a6 6 0 0 1 12 0" />
      </>
    ),
  },
  {
    label: "體育投注",
    color: "#A1FF00",
    icon: iconWrap(
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 3v18M3 12h18M5.5 5.5l13 13M18.5 5.5l-13 13" />
      </>
    ),
  },
  {
    label: "捕魚專區",
    color: "#34CDFE",
    icon: iconWrap(
      <>
        <path d="M6 12c4-5 10-5 14 0-4 5-10 5-14 0z" />
        <circle cx="9" cy="12" r="1" fill="currentColor" />
        <path d="M20 12l2-3v6z" />
      </>
    ),
  },
  {
    label: "棋牌對戰",
    color: "#9CA3AF",
    icon: iconWrap(
      <>
        <path d="M12 2a5 5 0 0 0-5 5c0 3 3 5 5 7 2-2 5-4 5-7a5 5 0 0 0-5-5z" />
        <path d="M8 22h8l-2-5h-4z" />
      </>
    ),
  },
  {
    label: "任意彩票",
    color: "#FDE047",
    icon: iconWrap(
      <>
        <path d="M3 10a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v1a2 2 0 0 0 0 4v1a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-1a2 2 0 0 0 0-4z" />
        <path d="M9 8v10" strokeDasharray="2 2" />
      </>
    ),
  },
];

function NavItem({
  label,
  color,
  active,
  icon,
}: {
  label: string;
  color?: string;
  active?: boolean;
  icon: React.ReactNode;
}) {
  return (
    <a
      href="#"
      className={`group flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors ${
        active
          ? "bg-surface-2 text-foreground"
          : "text-muted hover:bg-surface-2 hover:text-foreground"
      }`}
    >
      <span
        className="grid place-items-center size-8 rounded-lg bg-surface-2 transition-colors"
        style={color && !active ? { color } : undefined}
      >
        {icon}
      </span>
      <span className="flex-1 truncate">{label}</span>
      {active && <span className="size-1.5 rounded-full bg-accent" />}
    </a>
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="px-3 pt-5 pb-2 text-[10px] font-black uppercase tracking-[0.15em] text-muted-2">
      {children}
    </p>
  );
}

export default function Sidebar() {
  return (
    <aside className="hidden lg:flex sticky top-16 h-[calc(100vh-4rem)] w-60 shrink-0 flex-col border-r border-[var(--border)] bg-background/80 backdrop-blur-xl">
      {/* Search */}
      <div className="p-3">
        <div className="flex items-center gap-2 rounded-xl bg-surface-2 px-3 py-2.5 text-sm text-muted focus-within:ring-2 focus-within:ring-[var(--accent-glow)] transition-colors">
          <svg className="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="11" cy="11" r="7" />
            <path d="m21 21-4.3-4.3" />
          </svg>
          <input
            placeholder="搜尋遊戲"
            className="flex-1 bg-transparent outline-none placeholder:text-muted-2 text-foreground"
          />
          <kbd className="text-[10px] font-bold text-muted-2 bg-surface-3 rounded px-1.5 py-0.5">
            /
          </kbd>
        </div>
      </div>

      {/* Scrollable nav */}
      <div className="flex-1 overflow-y-auto no-scrollbar px-2 pb-3">
        <SectionLabel>主選單</SectionLabel>
        <nav className="space-y-0.5">
          {mainNav.map((it) => (
            <NavItem key={it.label} {...it} />
          ))}
        </nav>

        <SectionLabel>遊戲分類</SectionLabel>
        <nav className="space-y-0.5">
          {categoryNav.map((it) => (
            <NavItem key={it.label} {...it} />
          ))}
        </nav>
      </div>

      {/* Footer CTA: customer service */}
      <div className="p-3">
        <button className="w-full flex items-center gap-2.5 rounded-xl bg-surface-2 hover:bg-surface-3 px-3 py-2.5 text-sm font-medium text-foreground transition-colors">
          <span className="grid place-items-center size-8 rounded-lg bg-surface-3 text-accent">
            <svg className="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M3 18v-6a9 9 0 0 1 18 0v6" />
              <path d="M21 19a2 2 0 0 1-2 2h-1v-6h3zM3 19a2 2 0 0 0 2 2h1v-6H3z" />
            </svg>
          </span>
          <span className="flex-1 text-left">
            <span className="block">24H 在線客服</span>
            <span className="block text-[10px] text-muted-2">隨時為您服務</span>
          </span>
          <span className="size-2 rounded-full bg-success animate-pulse" />
        </button>
      </div>
    </aside>
  );
}
