"use client";

import { useEffect, useState } from "react";

type Platform = "ios" | "android";

type Step = {
  text: string;
  hint?: string;
};

const IOS_STEPS: Step[] = [
  { text: "用 Safari 打開本頁", hint: "LINE 內建瀏覽器無法加到主畫面，需改用 Safari" },
  { text: "點底部工具列的「分享」按鈕" },
  { text: "往下滑，選「加入主畫面」" },
  { text: "右上角按「新增」完成" },
];

const ANDROID_STEPS: Step[] = [
  { text: "用 Chrome 打開本頁" },
  { text: "點右上角「⋮」選單" },
  { text: "選「安裝應用程式」或「加到主畫面」" },
  { text: "確認後即可在桌面找到 Win365" },
];

// Best-effort UA sniff for picking the default tab. We don't rely on this for
// anything important — it's just to save the user one tap. The tabs are always
// manually switchable.
function detectPlatform(): Platform {
  if (typeof navigator === "undefined") return "ios";
  const ua = navigator.userAgent;
  if (/Android/i.test(ua)) return "android";
  return "ios";
}

export default function PwaInstallGuide() {
  // SSR renders "ios" to avoid hydration mismatch; client effect upgrades.
  const [platform, setPlatform] = useState<Platform>("ios");

  useEffect(() => {
    setPlatform(detectPlatform());
  }, []);

  const steps = platform === "ios" ? IOS_STEPS : ANDROID_STEPS;

  return (
    <section className="mt-10 sm:mt-12">
      <p className="text-[10px] font-bold tracking-[0.2em] text-muted mb-2">
        加到主畫面
      </p>
      <h2 className="text-lg sm:text-xl font-black text-foreground mb-2">
        像 app 一樣一鍵開啟
      </h2>
      <p className="text-xs sm:text-sm leading-relaxed text-muted mb-5">
        把 Win365 加到手機主畫面，之後點圖示就能全螢幕打開，免開瀏覽器。
      </p>

      {/* Platform tabs */}
      <div
        role="tablist"
        aria-label="作業系統選擇"
        className="mb-4 inline-flex rounded-xl bg-surface p-1 text-sm font-bold"
      >
        <button
          type="button"
          role="tab"
          aria-selected={platform === "ios"}
          onClick={() => setPlatform("ios")}
          className={
            platform === "ios"
              ? "h-9 px-4 rounded-lg bg-surface-3 text-foreground transition-colors"
              : "h-9 px-4 rounded-lg text-muted hover:text-foreground transition-colors"
          }
        >
          iPhone
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={platform === "android"}
          onClick={() => setPlatform("android")}
          className={
            platform === "android"
              ? "h-9 px-4 rounded-lg bg-surface-3 text-foreground transition-colors"
              : "h-9 px-4 rounded-lg text-muted hover:text-foreground transition-colors"
          }
        >
          Android
        </button>
      </div>

      <ol className="space-y-3">
        {steps.map((s, i) => (
          <li
            key={s.text}
            className="flex gap-3 rounded-2xl bg-surface p-4 shadow-[0_1px_0_rgba(255,255,255,0.04)_inset,0_8px_24px_-12px_rgba(0,0,0,0.4)]"
          >
            <span className="grid size-8 shrink-0 place-items-center rounded-full bg-accent text-white text-sm font-black">
              {i + 1}
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold text-foreground">{s.text}</p>
              {s.hint && (
                <p className="mt-1 text-xs leading-relaxed text-muted">{s.hint}</p>
              )}
            </div>
          </li>
        ))}
      </ol>

      <p className="mt-4 text-[11px] leading-relaxed text-muted-2">
        提示：若已經加過但圖示還是舊的白底 logo，請長按圖示刪除後重新加入一次，iOS 才會抓到新的圖。
      </p>
    </section>
  );
}
