"use client";

import { useState } from "react";
import { ApiError } from "@/app/lib/api";
import { usePlatformAuth } from "./AuthContext";

// Forced login overlay for the platform back-office.
// Intentionally cannot be dismissed — no close button, no ESC handler.

export default function AdminLoginModal() {
  const { login } = usePlatformAuth();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (submitting) return;

    const trimmedUsername = username.trim();
    if (!trimmedUsername || !password) {
      setError("請輸入帳號與密碼");
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      await login(trimmedUsername, password);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 401) {
          setError("帳號或密碼錯誤");
        } else if (err.status === 0 || err.code === "NON_JSON_RESPONSE") {
          setError("無法連線到伺服器，請稍後再試");
        } else {
          setError(err.message || `登入失敗 (${err.code})`);
        }
      } else {
        setError("登入失敗，請稍後再試");
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-login-title"
    >
      <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm animate-fade-in" />

      <div className="fixed left-1/2 top-1/2 z-50 w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 -translate-y-1/2 rounded-lg border border-zinc-200 bg-white p-6 shadow-lg animate-scale-in">
        <div className="mb-6 flex flex-col items-center text-center">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo.png" alt="Win365" className="mb-3 h-12 w-12 object-contain" />
          <div className="text-base font-semibold text-zinc-900">Win365</div>
          <h2 id="admin-login-title" className="mt-0.5 text-sm font-medium text-zinc-700">
            平台超管後台
          </h2>
          <p className="mt-2 text-xs text-zinc-500">僅限授權人員 · 所有操作均會稽核記錄</p>
        </div>

        <form className="space-y-4" onSubmit={handleSubmit}>
          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-zinc-700">管理員帳號</span>
            <input
              type="text"
              required
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="admin"
              className="h-9 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent"
            />
          </label>

          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-zinc-700">密碼</span>
            <input
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="h-9 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent"
            />
          </label>

          {error && (
            <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="inline-flex h-9 w-full items-center justify-center gap-2 rounded-md bg-zinc-900 px-4 text-sm font-medium text-white hover:bg-zinc-800 transition-colors disabled:opacity-50"
          >
            {submitting ? "處理中..." : "登入"}
          </button>
        </form>

        <p className="mt-5 text-center text-[10px] leading-relaxed text-zinc-500">
          本系統為內部工具，未經授權的存取將被記錄並追究責任。
        </p>
      </div>
    </div>
  );
}
