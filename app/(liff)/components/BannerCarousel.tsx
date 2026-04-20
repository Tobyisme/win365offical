"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { apiFetch } from "@/app/lib/api";

type Banner = {
  id: string;
  title: string;
  image_url: string;
  target_url: string;
  target_blank: boolean;
};

// Auto-advance cadence. Long enough that readers can scan the banner copy,
// short enough that a 3-banner set cycles in <20s so nothing feels stuck.
const AUTO_INTERVAL_MS = 5000;
// Pixels of horizontal drag before we commit to a slide change. Below this we
// snap back — prevents accidental flips while the user is scrolling the page.
const SWIPE_THRESHOLD_PX = 40;
// How long after an interaction ends before auto-advance resumes. Gives users
// time to actually look at a slide they just swiped to.
const RESUME_DELAY_MS = 3000;

export default function BannerCarousel() {
  const [banners, setBanners] = useState<Banner[] | null>(null);
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [dragDx, setDragDx] = useState(0);
  const [dragging, setDragging] = useState(false);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const dragStartX = useRef<number | null>(null);
  const resumeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      try {
        // Server applies agent-line scoping from the caller's session cookie
        // (if any). No client-side filtering needed — anonymous callers get
        // only global banners; bound users additionally see their line's.
        const res = await apiFetch<{ data: Banner[] }>("/api/v1/banners");
        if (!cancelled) setBanners(res.data ?? []);
      } catch {
        // Banners are decorative — failing silently beats blocking the
        // homepage with an error box for a non-critical widget.
        if (!cancelled) setBanners([]);
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, []);

  const count = banners?.length ?? 0;

  const goTo = useCallback(
    (next: number) => {
      if (count <= 1) return;
      // Wrap modulo count so dot/arrow callers don't need to bounds-check.
      setIndex(((next % count) + count) % count);
    },
    [count],
  );

  const nudgeResume = useCallback(() => {
    setPaused(true);
    if (resumeTimer.current) clearTimeout(resumeTimer.current);
    resumeTimer.current = setTimeout(() => setPaused(false), RESUME_DELAY_MS);
  }, []);

  useEffect(() => {
    if (count <= 1 || paused) return;
    const id = setInterval(() => {
      setIndex((i) => (i + 1) % count);
    }, AUTO_INTERVAL_MS);
    return () => clearInterval(id);
  }, [count, paused]);

  useEffect(() => {
    return () => {
      if (resumeTimer.current) clearTimeout(resumeTimer.current);
    };
  }, []);

  const onPointerDown = (e: React.PointerEvent) => {
    if (count <= 1) return;
    setDragging(true);
    dragStartX.current = e.clientX;
    setPaused(true);
    // Capture so we keep getting move/up even if the pointer leaves the track.
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (dragStartX.current == null) return;
    setDragDx(e.clientX - dragStartX.current);
  };

  const endDrag = (e: React.PointerEvent) => {
    if (dragStartX.current == null) return;
    const dx = e.clientX - dragStartX.current;
    dragStartX.current = null;
    setDragging(false);
    setDragDx(0);
    if (Math.abs(dx) > SWIPE_THRESHOLD_PX) {
      goTo(index + (dx < 0 ? 1 : -1));
    }
    nudgeResume();
  };

  if (!banners || banners.length === 0) return null;

  const single = banners.length === 1;

  return (
    <section
      role="region"
      aria-roledescription="carousel"
      aria-label="廣告輪播"
      tabIndex={0}
      onMouseEnter={() => !single && setPaused(true)}
      onMouseLeave={() => !single && nudgeResume()}
      onKeyDown={(e) => {
        if (single) return;
        if (e.key === "ArrowLeft") {
          goTo(index - 1);
          nudgeResume();
        } else if (e.key === "ArrowRight") {
          goTo(index + 1);
          nudgeResume();
        }
      }}
      className="relative mx-auto w-full max-w-[1024px] overflow-hidden rounded-2xl bg-surface shadow-[0_1px_0_rgba(255,255,255,0.04)_inset,0_8px_24px_-12px_rgba(0,0,0,0.4)] outline-none focus-visible:ring-2 focus-visible:ring-accent"
    >
      <div
        ref={trackRef}
        onPointerDown={single ? undefined : onPointerDown}
        onPointerMove={single ? undefined : onPointerMove}
        onPointerUp={single ? undefined : endDrag}
        onPointerCancel={single ? undefined : endDrag}
        className="relative aspect-video w-full touch-pan-y select-none"
      >
        <div
          className="absolute inset-0 flex h-full"
          style={{
            width: `${banners.length * 100}%`,
            transform: `translateX(calc(${-index * (100 / banners.length)}% + ${dragDx}px))`,
            // Skip the transition while the finger is down — otherwise the
            // slide lags behind the pointer and the gesture feels rubbery.
            transition: dragging ? "none" : "transform 0.4s ease",
          }}
        >
          {banners.map((b) => {
            const clickable = b.target_url && b.target_url.length > 0;
            const img = (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={b.image_url}
                alt={b.title}
                draggable={false}
                className="block h-full w-full object-cover"
              />
            );
            return (
              <div
                key={b.id}
                className="relative h-full shrink-0"
                style={{ width: `${100 / banners.length}%` }}
              >
                {clickable ? (
                  <a
                    href={b.target_url}
                    target={b.target_blank ? "_blank" : undefined}
                    rel={b.target_blank ? "noopener noreferrer" : undefined}
                    className="block h-full w-full"
                    // Suppress click if the user actually dragged — otherwise a
                    // horizontal swipe on a clickable banner navigates away.
                    onClick={(e) => {
                      if (Math.abs(dragDx) > 5) e.preventDefault();
                    }}
                  >
                    {img}
                  </a>
                ) : (
                  img
                )}
              </div>
            );
          })}
        </div>
      </div>

      {!single && (
        <>
          <button
            type="button"
            aria-label="上一張"
            onClick={() => {
              goTo(index - 1);
              nudgeResume();
            }}
            className="hidden lg:grid absolute left-3 top-1/2 -translate-y-1/2 size-10 place-items-center rounded-full bg-black/40 text-white backdrop-blur-sm hover:bg-black/60 transition-colors"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" className="size-5">
              <path d="m15 18-6-6 6-6" />
            </svg>
          </button>
          <button
            type="button"
            aria-label="下一張"
            onClick={() => {
              goTo(index + 1);
              nudgeResume();
            }}
            className="hidden lg:grid absolute right-3 top-1/2 -translate-y-1/2 size-10 place-items-center rounded-full bg-black/40 text-white backdrop-blur-sm hover:bg-black/60 transition-colors"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" className="size-5">
              <path d="m9 6 6 6-6 6" />
            </svg>
          </button>

          <div className="absolute inset-x-0 bottom-2 sm:bottom-3 flex items-center justify-center gap-1.5">
            {banners.map((b, i) => (
              <button
                key={b.id}
                type="button"
                aria-label={`前往第 ${i + 1} 張`}
                aria-current={i === index}
                onClick={() => {
                  goTo(i);
                  nudgeResume();
                }}
                className={`h-1.5 rounded-full transition-all duration-300 ${
                  i === index
                    ? "w-6 bg-white"
                    : "w-1.5 bg-white/45 hover:bg-white/70"
                }`}
              />
            ))}
          </div>
        </>
      )}
    </section>
  );
}
