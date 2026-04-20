type GameCardProps = {
  title: string;
  subtitle: string;
  tag?: string;
  gameCount: number;
  hot?: boolean;
  emoji: string;
  gradient: string;
};

export default function GameCard({
  title,
  subtitle,
  tag,
  gameCount,
  hot,
  emoji,
  gradient,
}: GameCardProps) {
  return (
    <article
      className="
        card-shimmer group relative isolate overflow-hidden
        rounded-3xl
        bg-surface
        shadow-[0_1px_0_rgba(255,255,255,0.04)_inset,0_8px_24px_-12px_rgba(0,0,0,0.4)]
        p-5 sm:p-6
        transition-all duration-300
        hover:bg-surface-2 hover:-translate-y-1
        hover:shadow-[0_12px_32px_-12px_rgba(0,0,0,0.5)]
      "
    >
      {hot && (
        <span
          className="
            absolute left-4 top-4 z-10
            inline-flex items-center gap-1
            rounded-full bg-accent/15 px-2.5 py-1
            text-[10px] font-bold text-accent
            border border-[var(--accent)]/30
          "
        >
          <span className="size-1.5 rounded-full bg-accent animate-pulse" />
          熱門
        </span>
      )}

      <div
        className="
          relative h-40 sm:h-48 lg:h-52
          overflow-hidden rounded-2xl
          flex items-center justify-center
        "
        style={{ background: gradient }}
      >
        <div
          className="
            absolute inset-0 opacity-40
            bg-[radial-gradient(circle_at_30%_20%,rgba(255,255,255,0.3),transparent_50%)]
          "
        />
        <span
          className="
            relative text-7xl sm:text-8xl
            drop-shadow-[0_8px_24px_rgba(0,0,0,0.5)]
            transition-transform duration-500
            group-hover:scale-110 group-hover:rotate-6
          "
        >
          {emoji}
        </span>
        <div className="absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-black/50 to-transparent" />
      </div>

      <div className="mt-5 flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 mb-1.5">
            {tag && (
              <span className="rounded-md bg-surface-3 px-2 py-0.5 text-[11px] font-bold tracking-wider text-foreground">
                {tag}
              </span>
            )}
            <span className="text-xs text-muted-2">{gameCount} 款遊戲</span>
          </div>
          <h3 className="text-xl sm:text-2xl font-bold text-foreground truncate">
            {title}
          </h3>
          <p className="mt-1 text-sm text-muted line-clamp-2">{subtitle}</p>
        </div>
      </div>

      <button
        className="
          mt-5 flex items-center justify-center gap-2
          w-full rounded-2xl
          bg-accent text-white
          py-3 text-sm font-bold
          shadow-[0_4px_12px_-2px_var(--accent-glow)]
          transition-colors duration-200
          hover:bg-accent-2
          active:scale-[0.98]
        "
      >
        立即進入
        <svg
          className="size-4 transition-transform group-hover:translate-x-1"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M5 12h14" />
          <path d="m12 5 7 7-7 7" />
        </svg>
      </button>
    </article>
  );
}
