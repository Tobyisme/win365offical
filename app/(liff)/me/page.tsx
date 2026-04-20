"use client";

import Link from "next/link";
import { useState } from "react";

import { useLiffAuth } from "../components/AuthContext";
import LoginModal from "../components/LoginModal";

export default function MePage() {
  const { state, user, me, loginWithLine, logout } = useLiffAuth();

  if (state === "loading") {
    return <MeLoading />;
  }

  if (state === "anonymous") {
    return <MeAnonymous onLogin={() => void loginWithLine()} />;
  }

  return (
    <>
      <MeAuthed
        name={user?.display_name || "LINE 用戶"}
        pictureUrl={user?.picture_url || ""}
        agentCode={me?.agent_line_code || ""}
        agentName={me?.agent_line_name || ""}
        boundAt={me?.bound_at}
        bound={state === "authed-bound"}
        onLogout={logout}
      />
      <LoginModal />
    </>
  );
}

function MeLoading() {
  return (
    <div className="mx-auto w-full max-w-[720px] px-4 py-8">
      <div className="grid place-items-center py-32">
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
      </div>
    </div>
  );
}

function MeAnonymous({ onLogin }: { onLogin: () => void }) {
  return (
    <div className="mx-auto w-full max-w-[720px] px-4 py-8 sm:py-10">
      <div className="rounded-2xl bg-surface p-8 text-center shadow-[0_1px_0_rgba(255,255,255,0.04)_inset,0_8px_24px_-12px_rgba(0,0,0,0.4)]">
        <div className="mx-auto grid size-16 place-items-center text-accent">
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="size-8"
          >
            <circle cx="12" cy="8" r="4" />
            <path d="M4 21a8 8 0 0 1 16 0" />
          </svg>
        </div>
        <h1 className="mt-5 text-xl font-black text-foreground">
          尚未登入
        </h1>
        <p className="mt-2 text-sm text-muted">
          使用 LINE 登入以查看個人資料與已綁定代理線
        </p>
        <button
          type="button"
          onClick={onLogin}
          className="mt-5 inline-flex items-center justify-center gap-2 rounded-xl bg-accent px-6 py-3 text-sm font-bold text-white shadow-[0_4px_12px_-2px_var(--accent-glow)] transition-colors hover:bg-accent-2"
        >
          登入 LINE
        </button>
      </div>
    </div>
  );
}

type AuthedProps = {
  name: string;
  pictureUrl: string;
  agentCode: string;
  agentName: string;
  boundAt?: string;
  bound: boolean;
  onLogout: () => void;
};

function MeAuthed({
  name,
  pictureUrl,
  agentCode,
  agentName,
  boundAt,
  bound,
  onLogout,
}: AuthedProps) {
  const [confirming, setConfirming] = useState(false);

  return (
    <div className="mx-auto w-full max-w-[720px] px-4 py-6 sm:py-8">
      {/* Profile hero */}
      <section className="rounded-2xl bg-gradient-to-br from-accent/20 via-surface to-surface p-5 shadow-[0_1px_0_rgba(255,255,255,0.04)_inset,0_8px_24px_-12px_rgba(0,0,0,0.4)]">
        <div className="flex items-center gap-4">
          {pictureUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={pictureUrl}
              alt={name}
              className="size-16 rounded-2xl object-cover ring-2 ring-[var(--accent)]/40"
            />
          ) : (
            <div className="grid size-16 place-items-center rounded-2xl bg-surface-2 text-2xl font-black text-accent ring-2 ring-[var(--accent)]/40">
              {name.slice(0, 1).toUpperCase()}
            </div>
          )}
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-xl font-black text-foreground">
              {name}
            </h1>
            <span
              className={[
                "mt-2 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold",
                bound
                  ? "bg-success/15 text-success"
                  : "bg-gold/15 text-gold",
              ].join(" ")}
            >
              <span
                className={[
                  "size-1.5 rounded-full",
                  bound ? "bg-success" : "bg-gold",
                ].join(" ")}
              />
              {bound ? "已綁定代理" : "尚未綁定代理"}
            </span>
          </div>
        </div>
      </section>

      {/* Info rows */}
      <section className="mt-4 overflow-hidden rounded-2xl bg-surface shadow-[0_1px_0_rgba(255,255,255,0.04)_inset,0_8px_24px_-12px_rgba(0,0,0,0.4)]">
        <InfoRow
          label="代理線代碼"
          value={agentCode || "—"}
          copyable={!!agentCode}
        />
        <InfoRow label="代理線名稱" value={agentName || "—"} />
        <InfoRow
          label="綁定時間"
          value={boundAt ? formatDate(boundAt) : "—"}
        />
      </section>

      {/* Actions */}
      <section className="mt-6 space-y-2">
        <ActionButton
          href="/terms"
          label="服務條款"
          icon={
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="size-5"
            >
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
              <path d="M14 2v6h6" />
              <path d="M8 13h8M8 17h5" />
            </svg>
          }
        />
        <ActionButton
          href="/privacy"
          label="隱私權政策"
          icon={
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="size-5"
            >
              <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
            </svg>
          }
        />
      </section>

      {/* Logout */}
      <section className="mt-6">
        {confirming ? (
          <div className="rounded-2xl bg-surface p-4 shadow-[0_1px_0_rgba(255,255,255,0.04)_inset,0_8px_24px_-12px_rgba(0,0,0,0.4)]">
            <p className="text-sm font-bold text-foreground">確認要登出嗎？</p>
            <p className="mt-1 text-xs text-muted">
              登出後需再次透過 LINE 授權才能進入平台
            </p>
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={() => setConfirming(false)}
                className="flex-1 rounded-xl bg-surface-2 px-4 py-2.5 text-sm font-bold text-muted transition-colors hover:bg-surface-3 hover:text-foreground"
              >
                取消
              </button>
              <button
                type="button"
                onClick={onLogout}
                className="flex-1 rounded-xl bg-danger px-4 py-2.5 text-sm font-bold text-white transition-colors hover:opacity-90"
              >
                確認登出
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setConfirming(true)}
            className="w-full rounded-xl bg-surface px-4 py-3 text-sm font-bold text-danger shadow-[0_1px_0_rgba(255,255,255,0.04)_inset,0_8px_24px_-12px_rgba(0,0,0,0.4)] transition-colors hover:bg-surface-2"
          >
            登出
          </button>
        )}
      </section>
    </div>
  );
}

function InfoRow({
  label,
  value,
  copyable,
  mono,
}: {
  label: string;
  value: string;
  copyable?: boolean;
  mono?: boolean;
}) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore — clipboard may be blocked in some LIFF webviews
    }
  };

  return (
    <div className="flex items-center justify-between gap-3 border-b border-[var(--border)] px-4 py-3 last:border-b-0">
      <span className="shrink-0 text-xs font-bold tracking-wider text-muted">
        {label}
      </span>
      <div className="flex min-w-0 items-center gap-2">
        <span
          className={[
            "truncate text-sm font-medium text-foreground",
            mono ? "font-mono text-xs" : "",
          ].join(" ")}
        >
          {value}
        </span>
        {copyable && (
          <button
            type="button"
            onClick={copy}
            aria-label="複製"
            className="grid size-7 shrink-0 place-items-center rounded-lg bg-surface-2 text-muted transition-colors hover:bg-surface-3 hover:text-foreground"
          >
            {copied ? (
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="size-4 text-success"
              >
                <path d="m5 12 5 5 9-11" />
              </svg>
            ) : (
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="size-4"
              >
                <rect x="9" y="9" width="12" height="12" rx="2" />
                <path d="M5 15V5a2 2 0 0 1 2-2h10" />
              </svg>
            )}
          </button>
        )}
      </div>
    </div>
  );
}

function ActionButton({
  href,
  label,
  hint,
  icon,
}: {
  href?: string;
  label: string;
  hint?: string;
  icon: React.ReactNode;
}) {
  const body = (
    <>
      <span className="grid size-10 shrink-0 place-items-center text-accent">
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-bold text-foreground">
          {label}
        </span>
        {hint && (
          <span className="block text-[11px] text-muted">{hint}</span>
        )}
      </span>
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="size-4 shrink-0 text-muted-2"
      >
        <path d="m9 18 6-6-6-6" />
      </svg>
    </>
  );
  const cls =
    "flex w-full items-center gap-3 rounded-2xl bg-surface px-4 py-3 text-left shadow-[0_1px_0_rgba(255,255,255,0.04)_inset,0_8px_24px_-12px_rgba(0,0,0,0.4)] transition-colors hover:bg-surface-2";
  if (href) {
    return (
      <Link href={href} className={cls}>
        {body}
      </Link>
    );
  }
  return (
    <button type="button" className={cls}>
      {body}
    </button>
  );
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}/${m}/${day}`;
}
