"use client";

import BannerCarousel from "./components/BannerCarousel";
import { useLiffAuth } from "./components/AuthContext";
import LoginModal from "./components/LoginModal";
import ServicesGrid from "./components/ServicesGrid";

export default function Home() {
  const { state } = useLiffAuth();

  if (state === "loading") {
    return (
      <div className="mx-auto w-full max-w-[1600px] px-4 sm:px-6 lg:px-8 py-6 sm:py-8 lg:py-10">
        <div className="grid place-items-center py-32">
          <div className="flex flex-col items-center gap-4">
            <svg
              className="size-10 animate-spin text-accent"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinecap="round"
            >
              <path d="M21 12a9 9 0 1 1-6.2-8.55" />
            </svg>
            <p className="text-sm font-bold text-muted">載入中…</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="pt-4 sm:pt-6 lg:pt-8">
        <BannerCarousel />
      </div>
      <div className="mx-auto w-full max-w-[1600px] px-4 sm:px-6 lg:px-8 py-6 sm:py-8 lg:py-10">
        {state === "authed-bound" ? (
          <ServicesGrid />
        ) : (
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
            </div>
            <div className="rounded-2xl bg-surface shadow-[0_1px_0_rgba(255,255,255,0.04)_inset,0_8px_24px_-12px_rgba(0,0,0,0.4)] p-8 text-center text-sm text-muted">
              完成 LINE 登入與代理線綁定後，即可查看可用平台
            </div>
          </section>
        )}
      </div>

      <LoginModal />
    </>
  );
}
