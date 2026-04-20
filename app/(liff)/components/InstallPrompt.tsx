"use client";

import { useCallback, useEffect, useState } from "react";

// "Add to home screen" floating prompt for the LIFF PWA.
//
// Three display modes:
//   - "android": Chrome / Edge / Samsung Internet fire `beforeinstallprompt`.
//     We capture it, show our own UI, and call prompt.prompt() on click.
//   - "ios":     Safari has no programmatic install API. We show a short
//     instruction banner only when the page is not already standalone.
//   - "none":    Hide (already installed, LINE in-app browser, or dismissed).
//
// The component is rendered inside (liff) layout, so it's already scoped to
// the win365 subdomain by routing.

const DISMISS_KEY = "win365.install.dismissed_at";
const DISMISS_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

type Mode = "hidden" | "android" | "ios";

// BeforeInstallPromptEvent is non-standard; type it locally instead of pulling
// a DOM lib flag just for one event.
type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

function isStandalone(): boolean {
  if (typeof window === "undefined") return false;
  if (window.matchMedia?.("(display-mode: standalone)").matches) return true;
  // iOS Safari exposes this legacy flag when launched from the home screen.
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return nav.standalone === true;
}

function isIos(): boolean {
  if (typeof navigator === "undefined") return false;
  return /iPhone|iPad|iPod/i.test(navigator.userAgent);
}

function isLineInApp(): boolean {
  if (typeof navigator === "undefined") return false;
  // LINE's webview UA always contains "Line/<version>". It has no native
  // "add to home screen" path, so the prompt would be noise.
  return /Line\//i.test(navigator.userAgent);
}

function dismissedRecently(): boolean {
  if (typeof localStorage === "undefined") return false;
  const raw = localStorage.getItem(DISMISS_KEY);
  if (!raw) return false;
  const ts = Number(raw);
  if (!Number.isFinite(ts)) return false;
  return Date.now() - ts < DISMISS_WINDOW_MS;
}

export default function InstallPrompt() {
  const [mode, setMode] = useState<Mode>("hidden");
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(
    null,
  );
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (isStandalone() || isLineInApp() || dismissedRecently()) return;

    const onBeforeInstall = (e: Event) => {
      // Prevent Chrome's mini-infobar so our custom UI is the only affordance.
      e.preventDefault();
      setDeferred(e as BeforeInstallPromptEvent);
      setMode("android");
    };

    const onInstalled = () => {
      setMode("hidden");
      setDeferred(null);
    };

    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onInstalled);

    // iOS never fires beforeinstallprompt, show the instructional variant.
    if (isIos()) setMode("ios");

    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  const handleInstall = useCallback(async () => {
    if (!deferred || busy) return;
    setBusy(true);
    try {
      await deferred.prompt();
      const { outcome } = await deferred.userChoice;
      if (outcome === "dismissed") {
        // Treat a hard dismiss from the system dialog as a "remind me later".
        try {
          localStorage.setItem(DISMISS_KEY, String(Date.now()));
        } catch {
          // Private mode: ignore, we'll just show again next load.
        }
      }
      setDeferred(null);
      setMode("hidden");
    } finally {
      setBusy(false);
    }
  }, [deferred, busy]);

  const handleDismiss = useCallback(() => {
    try {
      localStorage.setItem(DISMISS_KEY, String(Date.now()));
    } catch {
      // Private mode: ignore.
    }
    setMode("hidden");
  }, []);

  if (mode === "hidden") return null;

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-20 z-40 flex justify-center px-4 lg:bottom-6">
      <div
        role="dialog"
        aria-live="polite"
        className="pointer-events-auto w-full max-w-md rounded-2xl border border-[var(--border)] bg-surface-2/95 p-4 shadow-[0_12px_40px_-12px_rgba(0,0,0,0.6)] backdrop-blur-md animate-fade-in"
      >
        <div className="flex items-start gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/icon-192.png"
            alt=""
            className="size-10 shrink-0 rounded-xl"
          />
          <div className="min-w-0 flex-1">
            {mode === "android" ? (
              <>
                <p className="text-sm font-bold text-foreground">
                  加到主畫面
                </p>
                <p className="mt-0.5 text-xs leading-relaxed text-muted">
                  更像 App 一樣快速開啟 Win365
                </p>
              </>
            ) : (
              <>
                <p className="text-sm font-bold text-foreground">
                  加到主畫面
                </p>
                <p className="mt-0.5 text-xs leading-relaxed text-muted">
                  點下方
                  <span className="mx-1 inline-flex items-center align-middle">
                    <svg
                      className="size-4"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M12 3v12" />
                      <path d="m7 8 5-5 5 5" />
                      <path d="M5 15v4a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4" />
                    </svg>
                  </span>
                  分享圖示，再選「加入主畫面」
                </p>
              </>
            )}
          </div>
          <button
            type="button"
            onClick={handleDismiss}
            aria-label="關閉"
            className="-m-1 rounded-lg p-1 text-muted-2 transition-colors hover:bg-surface-3 hover:text-muted"
          >
            <svg
              className="size-4"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M18 6 6 18" />
              <path d="m6 6 12 12" />
            </svg>
          </button>
        </div>

        {mode === "android" && (
          <div className="mt-3 flex items-center gap-2">
            <button
              type="button"
              onClick={handleDismiss}
              className="h-9 flex-1 rounded-xl border border-[var(--border)] bg-surface-3 px-3 text-xs font-bold text-muted transition-colors hover:text-foreground"
            >
              稍後
            </button>
            <button
              type="button"
              onClick={() => void handleInstall()}
              disabled={busy}
              className="h-9 flex-[1.3] rounded-xl bg-accent px-3 text-xs font-bold text-white shadow-[0_4px_12px_-2px_var(--accent-glow)] transition-colors hover:bg-accent-2 active:brightness-95 disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {busy ? "安裝中…" : "安裝"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
