"use client";

import { useEffect, useState } from "react";
import { ApiError } from "@/app/lib/api";
import { useAgentAuth } from "./AuthContext";

// Read an agent code from the landing URL so operators can share
// https://agent.mochi.services/?ref=bchg (or shorthand ?=bchg / ?bchg)
// and skip manual entry. Key priority: ref → code → empty-key → first pair.
function extractAgentCodeFromSearch(search: string): string | null {
  try {
    const params = new URLSearchParams(search);
    const keys = ["ref", "code", ""] as const;
    for (const k of keys) {
      const v = params.get(k);
      if (v && v.trim()) return v.trim();
    }
    for (const [key, value] of params.entries()) {
      if (value && value.trim()) return value.trim();
      if (key && !value) return key.trim();
    }
    return null;
  } catch {
    return null;
  }
}

// Forced login modal for the agent-line back-office.
// Intentionally has no close (X) button — the shell is gated behind auth.

export default function AgentLoginModal() {
  const [code, setCode] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const { login } = useAgentAuth();

  useEffect(() => {
    if (typeof window === "undefined") return;
    const fromUrl = extractAgentCodeFromSearch(window.location.search);
    if (fromUrl) {
      setCode(fromUrl);
      // Strip the query so a reload doesn't re-trigger (and the code doesn't
      // sit in the address bar while the operator types their password).
      try {
        const url = new URL(window.location.href);
        url.search = "";
        window.history.replaceState({}, "", url.toString());
      } catch {
        // ignore
      }
    }
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pending) return;
    setError(null);
    setPending(true);
    try {
      await login(code, username, password);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 401 || err.status === 403) {
          setError("代理編號 / 帳號 / 密碼 不正確");
        } else if (err.status === 404) {
          setError("代理線不存在");
        } else {
          setError(err.message || "登入失敗，請稍後再試");
        }
      } else {
        setError("無法連線至伺服器");
      }
    } finally {
      setPending(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="agent-login-title"
    >
      <div className="fixed inset-0 bg-black/40 backdrop-blur-sm z-50 animate-fade-in" />
      <div className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-full max-w-sm rounded-lg border border-zinc-200 bg-white p-6 shadow-lg z-50 animate-scale-in">
        <div className="mb-6 flex flex-col items-center text-center">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo.png" alt="Win365" className="mb-3 h-12 w-12 object-contain" />
          <div className="text-base font-semibold text-zinc-900">Win365</div>
          <h1
            id="agent-login-title"
            className="mt-0.5 text-sm font-medium text-zinc-700"
          >
            代理線後台
          </h1>
          <p className="mt-2 text-xs text-zinc-500">請輸入代理編號、管理員帳號與密碼</p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-zinc-700">
              代理編號
            </label>
            <input
              type="text"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              required
              autoCapitalize="characters"
              autoComplete="off"
              disabled={pending}
              className="w-full h-9 rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent disabled:opacity-60"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-zinc-700">
              管理員帳號
            </label>
            <input
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              required
              autoComplete="username"
              disabled={pending}
              className="w-full h-9 rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent disabled:opacity-60"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-zinc-700">
              密碼
            </label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              autoComplete="current-password"
              disabled={pending}
              className="w-full h-9 rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent disabled:opacity-60"
            />
          </div>

          {error && (
            <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={pending}
            className="w-full inline-flex items-center justify-center gap-2 h-9 px-4 rounded-md bg-zinc-900 text-white text-sm font-medium hover:bg-zinc-800 transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {pending ? "處理中..." : "登入後台"}
          </button>
        </form>
      </div>
    </div>
  );
}
