"use client";

import { useCallback, useEffect, useState } from "react";

import { apiFetch, ApiError } from "@/app/lib/api";
import type { LaunchResponse, ServiceListItem } from "@/app/lib/types";
import { isSafeExternalURL } from "@/app/lib/url-safety";

import { useLiffAuth } from "./AuthContext";

type ServiceTypeBadge = {
  label: string;
  gradient: string;
  emoji: string;
};

const SERVICE_TYPE_META: Record<string, ServiceTypeBadge> = {
  electronic: {
    label: "電子",
    gradient:
      "linear-gradient(135deg, #0047E1 0%, #613BE9 50%, #00F5A0 100%)",
    emoji: "SLOT",
  },
  live: {
    label: "真人",
    gradient:
      "linear-gradient(135deg, #AB1A2E 0%, #E11D48 50%, #FB923C 100%)",
    emoji: "LIVE",
  },
  sports: {
    label: "體育",
    gradient:
      "linear-gradient(135deg, #06856D 0%, #00DC82 50%, #A1FF00 100%)",
    emoji: "SPORT",
  },
  fishing: {
    label: "捕魚",
    gradient:
      "linear-gradient(135deg, #0891B2 0%, #34CDFE 50%, #7DD3FC 100%)",
    emoji: "FISH",
  },
  board: {
    label: "棋牌",
    gradient:
      "linear-gradient(135deg, #1F2937 0%, #4B5563 50%, #9CA3AF 100%)",
    emoji: "CARD",
  },
  lottery: {
    label: "彩票",
    gradient:
      "linear-gradient(135deg, #7C2D12 0%, #F59E0B 50%, #FDE047 100%)",
    emoji: "LOTTO",
  },
  other: {
    label: "其他",
    gradient:
      "linear-gradient(135deg, #27272A 0%, #52525B 50%, #A1A1AA 100%)",
    emoji: "GAME",
  },
};

function metaFor(type: string): ServiceTypeBadge {
  return SERVICE_TYPE_META[type] ?? SERVICE_TYPE_META.other;
}

export default function ServicesGrid() {
  const { state } = useLiffAuth();
  const [services, setServices] = useState<ServiceListItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [launchingId, setLaunchingId] = useState<string | null>(null);
  // Touch-device "first-tap reveals CTA, second-tap launches" state.
  // Desktop hover uses pure CSS (group-hover) so it never needs this.
  const [activeId, setActiveId] = useState<string | null>(null);

  // Any tap outside the active card closes the overlay — matches how OS-level
  // popovers feel on touch and prevents stale overlays after scrolling away.
  useEffect(() => {
    if (!activeId) return;
    const onDocPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest(`[data-card-id="${activeId}"]`)) {
        setActiveId(null);
      }
    };
    document.addEventListener("pointerdown", onDocPointerDown);
    return () => document.removeEventListener("pointerdown", onDocPointerDown);
  }, [activeId]);

  useEffect(() => {
    if (state !== "authed-bound") return;
    let cancelled = false;

    const run = async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await apiFetch<{ data: ServiceListItem[] }>("/api/v1/services");
        if (!cancelled) {
          setServices(res.data ?? []);
        }
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof ApiError
              ? err.message || "無法取得服務列表"
              : "無法取得服務列表",
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [state]);

  const launch = useCallback(
    async (service: ServiceListItem) => {
      if (launchingId) return;
      if (service.maintenance) return;
      if (!service.enabled_for_me) return;
      setLaunchingId(service.id);
      try {
        const resp = await apiFetch<LaunchResponse>(
          `/api/v1/services/${service.id}/launch`,
          { method: "POST" },
        );
        if (resp?.launch_url) {
          // Defense-in-depth: admin forms accept free-form URLs, so a typo
          // (or malicious admin) could produce a javascript:/data: URL. If we
          // navigated to it, the script would run inside the LIFF origin and
          // see the member's token. Reject anything not http(s) before
          // handing the string to window.open / window.location.
          if (!isSafeExternalURL(resp.launch_url)) {
            setError("服務設定異常，請聯繫客服");
            return;
          }
          // window.open for best LIFF / mobile browser compatibility.
          // noopener,noreferrer prevents the opened page from using
          // window.opener to navigate us back to a phishing URL, and keeps
          // Referer out of third-party logs.
          const w = window.open(resp.launch_url, "_blank", "noopener,noreferrer");
          if (!w) {
            window.location.href = resp.launch_url;
          }
        }
      } catch (err) {
        setError(
          err instanceof ApiError
            ? err.message || "啟動服務失敗"
            : "啟動服務失敗",
        );
      } finally {
        setLaunchingId(null);
      }
    },
    [launchingId],
  );

  if (state !== "authed-bound") {
    return null;
  }

  return (
    <section>
      <div className="flex items-end justify-between mb-4 sm:mb-6">
        <div>
          <p className="text-[10px] sm:text-xs font-bold tracking-[0.2em] text-muted mb-1">
            遊戲平台
          </p>
          <h2 className="text-xl sm:text-2xl lg:text-3xl font-black">
            全部遊戲平台
          </h2>
        </div>
        {services.length > 0 && (
          <span className="text-xs sm:text-sm font-bold text-muted">
            共 {services.length} 項
          </span>
        )}
      </div>

      {error && (
        <div className="mb-4 rounded-xl bg-surface-2 px-4 py-3 text-sm text-[var(--danger)]">
          {error}
        </div>
      )}

      {loading && services.length === 0 ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4">
          {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
            <div
              key={i}
              className="h-56 rounded-2xl bg-surface animate-pulse"
            />
          ))}
        </div>
      ) : services.length === 0 ? (
        <div className="rounded-2xl bg-surface shadow-[0_1px_0_rgba(255,255,255,0.04)_inset,0_8px_24px_-12px_rgba(0,0,0,0.4)] p-8 text-center text-sm text-muted">
          目前沒有可用的遊戲平台
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4">
          {services.map((service) => {
            const meta = metaFor(service.service_type);
            const maintenance = service.maintenance;
            const entitled = service.enabled_for_me;
            // Priority: not entitled → 聯繫代理; entitled + maintenance →
            // 維護中; entitled + live → 立即進入. Cards always render so members
            // can see what their agent line offers.
            const launchable = entitled && !maintenance;
            const isLaunching = launchingId === service.id;
            const isActive = activeId === service.id;
            const ctaLabel = isLaunching
              ? "啟動中…"
              : !entitled
                ? "聯繫代理開通"
                : maintenance
                  ? "維護中"
                  : "立即進入";
            return (
              <article
                key={service.id}
                data-card-id={service.id}
                onClick={() => {
                  // Touch devices: first tap reveals the overlay, second tap
                  // on the CTA triggers launch (handled by the button). Pure
                  // hover devices fall through — `@media (hover: hover)` makes
                  // group-hover already do the right thing, so flipping this
                  // state on desktop clicks would just cause a no-op flicker.
                  if (
                    typeof window !== "undefined" &&
                    window.matchMedia("(hover: hover)").matches
                  ) {
                    return;
                  }
                  if (!isActive) setActiveId(service.id);
                }}
                className={`card-shimmer group relative isolate aspect-[3/4] overflow-hidden rounded-2xl bg-surface shadow-[0_1px_0_rgba(255,255,255,0.04)_inset,0_8px_24px_-12px_rgba(0,0,0,0.4)] transition-all duration-300 ${
                  launchable
                    ? "hover:-translate-y-1 hover:shadow-[0_16px_40px_-12px_var(--accent-glow)]"
                    : ""
                }`}
                style={{ background: meta.gradient }}
              >
                <div className="pointer-events-none absolute inset-0 opacity-40 bg-[radial-gradient(circle_at_30%_20%,rgba(255,255,255,0.3),transparent_50%)]" />

                {service.icon_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={service.icon_url}
                    alt={service.name}
                    className="absolute inset-0 h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.04]"
                  />
                ) : (
                  <span className="absolute inset-0 flex items-center justify-center text-3xl sm:text-4xl font-black tracking-[0.2em] text-white drop-shadow-[0_8px_24px_rgba(0,0,0,0.5)] transition-transform duration-500 group-hover:scale-110">
                    {meta.emoji}
                  </span>
                )}

                {/* Bottom gradient + title block — always visible, reads on
                    top of any icon art. */}
                <div className="pointer-events-none absolute inset-x-0 bottom-0 p-3 pt-20 bg-gradient-to-t from-black via-black/75 to-transparent">
                  <h3 className="text-sm sm:text-base font-bold text-white drop-shadow-[0_2px_8px_rgba(0,0,0,0.6)] truncate">
                    {service.name}
                  </h3>
                  {service.description && (
                    <p className="mt-0.5 text-[11px] sm:text-xs text-white/75 drop-shadow-[0_2px_6px_rgba(0,0,0,0.6)] line-clamp-1">
                      {service.description}
                    </p>
                  )}
                </div>

                {/* Status pill — entitlement/maintenance cues sit top-left so
                    members can scan the grid without hovering each card. */}
                {(!entitled || maintenance) && (
                  <span
                    className={`absolute left-2.5 top-2.5 z-10 inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[9px] font-bold backdrop-blur-sm ${
                      maintenance
                        ? "border-white/30 bg-black/40 text-white"
                        : "border-[var(--border-strong)] bg-black/45 text-white/85"
                    }`}
                  >
                    {maintenance ? "維護中" : "未開通"}
                  </span>
                )}

                {/* Reveal overlay — hover on desktop, tap-active on touch.
                    Pointer-events flip with the same states so the button
                    only intercepts clicks when it's actually visible. */}
                <div
                  className={`absolute inset-0 z-20 flex items-center justify-center bg-black/0 opacity-0 backdrop-blur-0 transition-all duration-200 group-hover:bg-black/55 group-hover:opacity-100 group-hover:backdrop-blur-[2px] ${
                    isActive
                      ? "!bg-black/55 !opacity-100 !backdrop-blur-[2px] pointer-events-auto"
                      : "pointer-events-none group-hover:pointer-events-auto"
                  }`}
                >
                  <button
                    type="button"
                    onClick={(e) => {
                      // Stop propagation so the article's onClick doesn't
                      // fire again and re-activate the already-active state
                      // (which we don't want to treat as a deactivation).
                      e.stopPropagation();
                      if (!launchable || isLaunching) return;
                      void launch(service);
                    }}
                    disabled={!launchable || isLaunching}
                    className="inline-flex items-center gap-1.5 rounded-full bg-accent text-white px-4 py-2 text-xs font-bold shadow-[0_4px_16px_-2px_var(--accent-glow)] transition-colors duration-200 hover:bg-accent-2 active:scale-[0.98] disabled:bg-white/15 disabled:text-white/70 disabled:shadow-none disabled:cursor-not-allowed"
                  >
                    {isLaunching && (
                      <svg
                        className="size-3.5 animate-spin"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.4"
                        strokeLinecap="round"
                      >
                        <path d="M21 12a9 9 0 1 1-6.2-8.55" />
                      </svg>
                    )}
                    {ctaLabel}
                    {launchable && !isLaunching && (
                      <svg
                        className="size-3.5"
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
                    )}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
