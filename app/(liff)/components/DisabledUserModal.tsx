"use client";

import { useEffect, useState } from "react";

import { useLiffAuth } from "./AuthContext";

// Full-screen blocking modal shown when the authenticated user's account has
// been disabled by platform admin. Intentionally not dismissable: the only
// way out is to log out (clearing the session) or to contact the agent to
// have the account re-enabled. ESC and backdrop clicks are ignored.
export default function DisabledUserModal() {
  const { state, me, logout } = useLiffAuth();
  const [loggingOut, setLoggingOut] = useState(false);

  const authed = state === "authed-bound" || state === "authed-unbound";
  const shouldShow = authed && me?.enabled === false;

  // Lock the body scroll while the modal is up so the page behind doesn't
  // become an interaction surface via keyboard tab / trackpad scroll.
  useEffect(() => {
    if (!shouldShow) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [shouldShow]);

  if (!shouldShow) return null;

  const handleLogout = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await logout();
    } finally {
      setLoggingOut(false);
    }
  };

  const agentLabel = me?.agent_line_name || me?.agent_line_code || null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="disabled-user-title"
      // z-[100] sits above Header (z-40), MobileBottomNav (z-40), and menu
      // overlays (z-30/40) — nothing else in the tree should outrank it.
      className="fixed inset-0 z-[100] flex items-center justify-center px-4 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
    >
      {/* Backdrop. pointer-events stay on so the user can see they can't click
          through, but we don't wire up onClick — closing is explicitly blocked. */}
      <div className="absolute inset-0 bg-black/80 backdrop-blur-md" />

      <div className="relative w-full max-w-sm rounded-2xl bg-surface-2 p-6 shadow-[0_1px_0_rgba(255,255,255,0.06)_inset,0_30px_80px_-20px_rgba(0,0,0,0.8)] animate-scale-in">
        <div className="flex flex-col items-center text-center">
          <div className="grid size-14 place-items-center rounded-full bg-danger/15 text-danger">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="size-7"
            >
              <circle cx="12" cy="12" r="10" />
              <path d="M4.93 4.93l14.14 14.14" />
            </svg>
          </div>

          <h2
            id="disabled-user-title"
            className="mt-4 text-xl font-black text-foreground"
          >
            帳號已停用
          </h2>

          <p className="mt-3 text-sm leading-relaxed text-muted">
            你的 Win365 帳號目前已被停用，所有遊戲平台暫時無法進入。
            如需恢復服務，請聯繫你的代理。
          </p>

          {agentLabel && (
            <div className="mt-5 w-full rounded-xl bg-surface-3 px-4 py-3 text-left">
              <p className="text-[10px] font-bold tracking-[0.2em] text-muted-2">
                你的代理
              </p>
              <p className="mt-1 text-sm font-bold text-foreground break-all">
                {agentLabel}
              </p>
            </div>
          )}

          <button
            type="button"
            onClick={handleLogout}
            disabled={loggingOut}
            className="mt-6 inline-flex h-11 w-full items-center justify-center rounded-xl bg-surface-3 px-4 text-sm font-bold text-foreground hover:bg-surface-3/80 transition-colors disabled:opacity-50"
          >
            {loggingOut ? "登出中…" : "登出"}
          </button>
        </div>
      </div>
    </div>
  );
}
