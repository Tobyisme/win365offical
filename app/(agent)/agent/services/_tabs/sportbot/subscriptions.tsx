"use client";

// Ported from sportbot SubscriptionsTab.tsx. Single endpoint:
// GET /api/agent/services/sportbot/api/admin/subscriptions — the Go proxy
// injects X-Internal-Token / X-Agent-Scope, so apiFetch here sends no
// Authorization header of its own.

import { useEffect, useMemo, useState } from "react";
import { apiFetch, ApiError } from "@/app/lib/api";
import { useServicePrefix } from "@/app/lib/service-prefix";

interface Subscription {
  id: number;
  line_user_id: string;
  line_display_name: string;
  auth_code: string;
  activated_at: string;
  expires_at: string;
  is_active: boolean;
  remaining_days: number | null;
  is_permanent: boolean;
}

// PROXY_BASE is built inside the component from useServicePrefix() so the
// same code runs under both /agent/services and /platform/services.

function IconRefresh({ size = 13 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 12a9 9 0 0 1 15.5-6.36L21 8" />
      <path d="M21 3v5h-5" />
      <path d="M21 12a9 9 0 0 1-15.5 6.36L3 16" />
      <path d="M3 21v-5h5" />
    </svg>
  );
}

type BadgeVariant = "green" | "red" | "yellow";
function Badge({ variant, children }: { variant: BadgeVariant; children: React.ReactNode }) {
  const map: Record<BadgeVariant, string> = {
    green: "border border-emerald-200 bg-emerald-50 text-emerald-700",
    red: "border border-rose-200 bg-rose-50 text-rose-700",
    yellow: "border border-amber-200 bg-amber-50 text-amber-700",
  };
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ${map[variant]}`}>{children}</span>
  );
}

function OverviewStat({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone: "emerald" | "amber" | "rose";
}) {
  const toneClass = {
    emerald: "border-emerald-200 bg-emerald-50 text-emerald-700",
    amber: "border-amber-200 bg-amber-50 text-amber-700",
    rose: "border-rose-200 bg-rose-50 text-rose-700",
  }[tone];

  return (
    <div className={`rounded-md border px-4 py-3 ${toneClass}`}>
      <p className="text-[11px] font-semibold uppercase tracking-[0.18em]">{label}</p>
      <p className="mt-2 text-2xl font-semibold">{value}</p>
    </div>
  );
}

export default function SportbotSubscriptionsTab() {
  const PROXY_BASE = `${useServicePrefix("sportbot")}/api/admin`;
  const [subs, setSubs] = useState<Subscription[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const { subscriptions } = await apiFetch<{ subscriptions: Subscription[] }>(
        `${PROXY_BASE}/subscriptions`,
      );
      setSubs(subscriptions);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "載入訂閱資料失敗");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let cancelled = false;

    const initialize = async () => {
      setLoading(true);
      setError(null);
      try {
        const { subscriptions } = await apiFetch<{ subscriptions: Subscription[] }>(
          `${PROXY_BASE}/subscriptions`,
        );
        if (cancelled) return;
        setSubs(subscriptions);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof ApiError ? err.message : "載入訂閱資料失敗");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void initialize();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [PROXY_BASE]);

  const stats = useMemo(
    () => ({
      active: subs.filter((sub) => sub.is_permanent || (sub.remaining_days ?? 0) > 3).length,
      expiringSoon: subs.filter(
        (sub) =>
          !sub.is_permanent && (sub.remaining_days ?? 0) > 0 && (sub.remaining_days ?? 0) <= 3,
      ).length,
      expired: subs.filter((sub) => !sub.is_permanent && (sub.remaining_days ?? 0) <= 0).length,
    }),
    [subs],
  );

  const statusVariant = (sub: Subscription): BadgeVariant => {
    const remainingDays = sub.remaining_days ?? 0;
    if (sub.is_permanent) return "green";
    if (remainingDays <= 0) return "red";
    if (remainingDays <= 3) return "yellow";
    return "green";
  };

  const statusLabel = (sub: Subscription) => {
    const remainingDays = sub.remaining_days ?? 0;
    if (sub.is_permanent) return "永久";
    if (remainingDays <= 0) return "已過期";
    if (remainingDays <= 3) return "即將到期";
    return "有效";
  };

  return (
    <div className="space-y-4">
      <section className="rounded-lg border border-zinc-200 bg-white">
        <div className="flex items-start justify-between gap-4 border-b border-zinc-200 px-4 py-3 sm:px-5">
          <h2 className="text-sm font-semibold text-zinc-900">訂閱概況</h2>
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-1.5 rounded-md border border-zinc-300 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-50"
            disabled={loading}
          >
            <IconRefresh size={13} />
            重新整理
          </button>
        </div>
        <div className="grid gap-3 px-4 py-4 sm:px-5 md:grid-cols-3">
          <OverviewStat label="有效中" value={stats.active} tone="emerald" />
          <OverviewStat label="即將到期" value={stats.expiringSoon} tone="amber" />
          <OverviewStat label="已過期" value={stats.expired} tone="rose" />
        </div>
      </section>

      <section className="rounded-lg border border-zinc-200 bg-white">
        <div className="border-b border-zinc-200 px-4 py-3 sm:px-5">
          <h2 className="text-sm font-semibold text-zinc-900">用戶訂閱列表</h2>
        </div>
        <div className="px-4 py-4 sm:px-5">
          {error ? (
            <div className="rounded-md border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
              {error}
            </div>
          ) : loading ? (
            <p className="py-10 text-center text-sm text-zinc-500">載入中...</p>
          ) : subs.length === 0 ? (
            <p className="py-10 text-center text-sm text-zinc-500">尚無用戶訂閱</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead>
                  <tr className="border-b border-zinc-200 text-left text-[11px] font-semibold uppercase tracking-[0.18em] text-zinc-500">
                    <th className="px-3 py-3">LINE 用戶</th>
                    <th className="px-3 py-3">授權碼</th>
                    <th className="px-3 py-3">啟用日</th>
                    <th className="px-3 py-3">到期日</th>
                    <th className="px-3 py-3">剩餘</th>
                    <th className="px-3 py-3">狀態</th>
                  </tr>
                </thead>
                <tbody>
                  {subs.map((sub) => (
                    <tr key={sub.id} className="border-b border-zinc-100 hover:bg-zinc-50">
                      <td className="px-3 py-3">
                        <div>
                          <p className="font-medium text-zinc-900">
                            {sub.line_display_name || "未命名"}
                          </p>
                          <p className="text-xs text-zinc-500">{sub.line_user_id.slice(0, 18)}...</p>
                        </div>
                      </td>
                      <td className="px-3 py-3">
                        <code className="rounded-md border border-zinc-200 bg-zinc-100 px-2.5 py-1 font-mono text-[12px] text-zinc-700">
                          {sub.auth_code}
                        </code>
                      </td>
                      <td className="px-3 py-3 text-zinc-500">
                        {new Date(sub.activated_at).toLocaleDateString("zh-TW")}
                      </td>
                      <td className="px-3 py-3 text-zinc-500">
                        {new Date(sub.expires_at).toLocaleDateString("zh-TW")}
                      </td>
                      <td className="px-3 py-3">
                        <span
                          className={
                            sub.is_permanent
                              ? "font-medium text-emerald-700"
                              : (sub.remaining_days ?? 0) <= 0
                                ? "font-medium text-rose-600"
                                : (sub.remaining_days ?? 0) <= 3
                                  ? "font-medium text-amber-600"
                                  : "font-medium text-zinc-700"
                          }
                        >
                          {sub.is_permanent
                            ? "永久"
                            : `${Math.max(0, sub.remaining_days ?? 0)} 天`}
                        </span>
                      </td>
                      <td className="px-3 py-3">
                        <Badge variant={statusVariant(sub)}>{statusLabel(sub)}</Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
