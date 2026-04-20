"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import { useLiffAuth } from "./AuthContext";

type Step = "welcome" | "bind" | "done";

const STEP_ORDER: Step[] = ["welcome", "bind", "done"];
const AGENT_CODE_PATTERN = /^[A-Za-z0-9]+$/;
const DONE_AUTO_CLOSE_MS = 1500;

function stepBarClass(current: Step, target: Step): string {
  const currentIdx = STEP_ORDER.indexOf(current);
  const targetIdx = STEP_ORDER.indexOf(target);
  if (targetIdx === currentIdx) return "w-10 bg-accent";
  if (targetIdx < currentIdx) return "w-4 bg-accent/60";
  return "w-4 bg-surface-3";
}

export default function LoginModal() {
  const { state, envError, loginWithLine, bindAgent, me, user } =
    useLiffAuth();

  const open = state === "anonymous" || state === "authed-unbound";

  const derivedStep: Step = state === "anonymous" ? "welcome" : "bind";

  const [step, setStep] = useState<Step>(derivedStep);
  const [agentCode, setAgentCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // Keep the step in sync with the auth state, except when we're showing the
  // "done" success screen (controlled internally before it auto-closes).
  useEffect(() => {
    if (!open) return;
    setStep((current) => (current === "done" ? current : derivedStep));
    setError(null);
  }, [derivedStep, open]);

  const handleLineLogin = useCallback(async () => {
    if (loading) return;
    setError(null);
    setLoading(true);
    try {
      await loginWithLine();
    } catch {
      setError("LINE 登入失敗，請稍後再試");
    } finally {
      setLoading(false);
    }
  }, [loading, loginWithLine]);

  const handleBind = useCallback(async () => {
    if (loading) return;
    const trimmed = agentCode.trim();
    if (!AGENT_CODE_PATTERN.test(trimmed)) {
      setError("代理編號格式不符，僅接受英文字母與數字");
      return;
    }
    setError(null);
    setLoading(true);
    try {
      const result = await bindAgent(trimmed);
      if (result.ok) {
        setStep("done");
      } else {
        setError(result.message);
      }
    } finally {
      setLoading(false);
    }
  }, [agentCode, bindAgent, loading]);

  // Auto-close the success screen once the backend-bound state has propagated.
  useEffect(() => {
    if (step !== "done") return;
    const t = setTimeout(() => {
      setStep("welcome");
      setAgentCode("");
    }, DONE_AUTO_CLOSE_MS);
    return () => clearTimeout(t);
  }, [step]);

  const stepIndicator = useMemo(
    () => (
      <div className="flex items-center justify-center gap-1.5 mb-6">
        {STEP_ORDER.map((s) => (
          <span
            key={s}
            className={`h-1.5 rounded-full transition-all duration-300 ${stepBarClass(step, s)}`}
          />
        ))}
      </div>
    ),
    [step],
  );

  if (!open && step !== "done") return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-background/70 backdrop-blur-sm animate-fade-in"
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        className="relative w-full max-w-sm rounded-3xl bg-surface-2 p-6 sm:p-8 shadow-[0_20px_60px_-20px_rgba(0,0,0,0.7)] animate-scale-in"
      >
        {stepIndicator}

        {envError && (
          <div className="mb-4 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
            {envError}
          </div>
        )}

        {step === "welcome" && (
          <div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/logo-full.png"
              alt="Win365"
              className="mx-auto mb-4 h-14 w-auto object-contain"
            />
            <p className="text-center text-sm text-muted">
              透過 LINE 快速登入，開始你的遊戲分析之旅
            </p>
            <button
              onClick={handleLineLogin}
              disabled={loading || Boolean(envError)}
              className="mt-8 flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-[#06C755] px-4 text-sm font-bold text-white shadow-[0_4px_12px_-2px_rgba(6,199,85,0.35)] hover:brightness-110 active:brightness-95 disabled:opacity-70 disabled:cursor-not-allowed transition-all"
            >
              {loading ? (
                <span className="inline-flex items-center gap-2">
                  <svg
                    className="size-4 animate-spin"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                  >
                    <path d="M21 12a9 9 0 1 1-6.2-8.55" />
                  </svg>
                  連接 LINE 中…
                </span>
              ) : (
                <>
                  <svg
                    className="size-5"
                    viewBox="0 0 24 24"
                    fill="currentColor"
                    aria-hidden="true"
                  >
                    <path d="M12 2C6.48 2 2 5.65 2 10.14c0 4.04 3.53 7.43 8.3 8.07.32.07.76.22.87.5.1.25.06.63.03.88l-.14.85c-.04.25-.2.98.85.53 1.05-.45 5.7-3.35 7.77-5.74C20.24 13.57 22 11.98 22 10.14 22 5.65 17.52 2 12 2z" />
                  </svg>
                  使用 LINE 登入
                </>
              )}
            </button>
            {error && (
              <p className="mt-3 text-center text-xs font-bold text-rose-400">
                {error}
              </p>
            )}
            <p className="mt-6 text-center text-[11px] leading-relaxed text-muted-2">
              登入即代表您同意
              <a
                href="#"
                className="mx-1 text-secondary underline underline-offset-2 hover:text-secondary-2"
              >
                服務條款
              </a>
              與
              <a
                href="#"
                className="mx-1 text-secondary underline underline-offset-2 hover:text-secondary-2"
              >
                隱私權政策
              </a>
            </p>
          </div>
        )}

        {step === "bind" && (
          <div>
            <h2 className="text-2xl sm:text-3xl font-black tracking-tight text-center">
              綁定代理編號
            </h2>
            <p className="mt-2 text-center text-sm text-muted">
              {user?.display_name
                ? `${user.display_name}，請輸入您的專屬代理編號`
                : "請輸入您的專屬代理編號以完成帳號綁定"}
            </p>

            <label
              htmlFor="agent-code"
              className="mt-8 block text-[11px] font-bold tracking-[0.2em] text-muted text-center"
            >
              AGENT CODE
            </label>
            <input
              id="agent-code"
              type="text"
              value={agentCode}
              onChange={(e) => {
                const filtered = e.target.value
                  .toUpperCase()
                  .replace(/[^A-Z0-9]/g, "");
                setAgentCode(filtered);
                if (error) setError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") void handleBind();
              }}
              maxLength={32}
              autoCapitalize="characters"
              autoComplete="off"
              spellCheck={false}
              placeholder="XXXX"
              disabled={loading}
              className="mt-2 block w-full rounded-2xl border border-[var(--border)] bg-surface-3 px-4 py-3 text-center text-xl font-black tracking-[0.35em] text-foreground uppercase placeholder:text-muted-2 placeholder:tracking-[0.35em] focus:border-[var(--accent)]/50 focus:outline-none focus:ring-2 focus:ring-[var(--accent-glow)] transition-colors disabled:opacity-60"
            />

            {error && (
              <p className="mt-2 text-center text-xs font-bold text-rose-400">
                {error}
              </p>
            )}

            <button
              onClick={() => void handleBind()}
              disabled={loading || agentCode.trim().length === 0}
              className="mt-6 flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-accent px-4 text-sm font-bold text-white shadow-[0_4px_12px_-2px_var(--accent-glow)] hover:bg-accent-2 active:brightness-95 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              {loading ? (
                <span className="inline-flex items-center gap-2">
                  <svg
                    className="size-4 animate-spin"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                  >
                    <path d="M21 12a9 9 0 1 1-6.2-8.55" />
                  </svg>
                  綁定中…
                </span>
              ) : (
                "綁定代理線"
              )}
            </button>
            <p className="mt-4 text-center text-[11px] text-muted-2">
              綁定後不可更改，請確認代理編號無誤
            </p>
          </div>
        )}

        {step === "done" && (
          <div className="text-center">
            <div className="mx-auto mt-2 grid size-16 place-items-center rounded-full bg-accent/15">
              <svg
                className="size-8 text-accent"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="3"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M5 12.5 10 17.5 20 7.5" />
              </svg>
            </div>
            <h2 className="mt-6 text-2xl sm:text-3xl font-black tracking-tight">
              綁定成功
            </h2>
            <p className="mt-2 text-sm text-muted">
              {me?.agent_line_name ? (
                <>
                  已綁定至{" "}
                  <span className="font-black tracking-[0.1em] text-accent">
                    {me.agent_line_name}
                  </span>
                </>
              ) : (
                <>
                  代理線{" "}
                  <span className="font-black tracking-[0.2em] text-accent">
                    {me?.agent_line_code ?? agentCode}
                  </span>{" "}
                  綁定成功
                </>
              )}
            </p>
            <p className="mt-6 text-xs text-muted-2">即將進入平台…</p>
          </div>
        )}
      </div>
    </div>
  );
}
