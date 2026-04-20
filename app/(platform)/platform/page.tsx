"use client";

import { useEffect, useState } from "react";
import { apiFetch, ApiError } from "@/app/lib/api";
import type { AgentLine, CursorList, Service } from "@/app/lib/types";
import { usePlatformAuth } from "../components/AuthContext";

// Dashboard overview — stat cards, recent agent lines table.
// Live data via parallel fetches for agent-lines + services.

type DashboardData = {
  agentLines: AgentLine[];
  services: Service[];
};

export default function PlatformDashboardPage() {
  const { token, isAuthed } = usePlatformAuth();
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // `token` may be null under cookie-session auth; rely on `isAuthed`.
    if (!isAuthed) return;
    let cancelled = false;

    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const [agentLinesRes, servicesRes] = await Promise.all([
          apiFetch<CursorList<AgentLine>>("/api/v1/admin/agent-lines?limit=50", {
            token,
          }),
          apiFetch<CursorList<Service>>("/api/v1/admin/services?limit=50", {
            token,
          }),
        ]);
        if (cancelled) return;
        setData({
          agentLines: agentLinesRes.data ?? [],
          services: servicesRes.data ?? [],
        });
      } catch (err) {
        if (cancelled) return;
        if (err instanceof ApiError) {
          setError(err.message || `載入失敗 (${err.code})`);
        } else {
          setError("載入儀表板資料失敗");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [isAuthed, token]);

  const agentLines = data?.agentLines ?? [];
  const services = data?.services ?? [];

  const agentLinesEnabled = agentLines.filter((l) => l.enabled).length;
  const agentLinesDisabled = agentLines.length - agentLinesEnabled;
  const servicesEnabled = services.filter((s) => s.enabled).length;
  const servicesDisabled = services.length - servicesEnabled;

  const STAT_CARDS = [
    {
      label: "代理線總數",
      value: agentLines.length,
      sub: `${agentLinesEnabled} 啟用 · ${agentLinesDisabled} 停用`,
    },
    {
      label: "服務總數",
      value: services.length,
      sub: `${servicesEnabled} 啟用 · ${servicesDisabled} 停用`,
    },
    {
      label: "啟用中代理線",
      value: agentLinesEnabled,
      sub: "可對外提供服務",
    },
    {
      label: "啟用中服務",
      value: servicesEnabled,
      sub: "納入代理線可授權清單",
    },
  ];

  const recent = [...agentLines]
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
    .slice(0, 8);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-zinc-900 sm:text-2xl">儀表板</h1>
        <p className="mt-1 text-xs text-zinc-600 sm:text-sm">平台整體概況</p>
      </div>

      {error && (
        <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {loading ? (
        <LoadingBlock />
      ) : (
        <>
          <section className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            {STAT_CARDS.map((card) => (
              <div
                key={card.label}
                className="rounded-lg border border-zinc-200 bg-white p-4 sm:p-6"
              >
                <div className="text-[11px] font-medium uppercase tracking-wider text-zinc-500 sm:text-xs">
                  {card.label}
                </div>
                <div className="mt-2 text-2xl font-bold text-zinc-900 sm:text-3xl">
                  {card.value}
                </div>
                <div className="mt-1 text-[11px] text-zinc-500 sm:text-xs">{card.sub}</div>
              </div>
            ))}
          </section>

          <section className="rounded-lg border border-zinc-200 bg-white">
            <div className="flex items-center justify-between border-b border-zinc-200 px-4 py-3 sm:px-6 sm:py-4">
              <h2 className="text-sm font-semibold text-zinc-900">最近建立的代理線</h2>
              <span className="text-xs text-zinc-500">最新 {recent.length} 筆</span>
            </div>
            {/* Desktop table */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full min-w-[720px] text-left text-sm">
                <thead className="bg-zinc-50 border-b border-zinc-200 text-xs font-medium uppercase tracking-wider text-zinc-500">
                  <tr>
                    <th className="px-4 py-3 font-medium">代碼</th>
                    <th className="px-4 py-3 font-medium">名稱</th>
                    <th className="px-4 py-3 font-medium">聯絡人</th>
                    <th className="px-4 py-3 font-medium">狀態</th>
                    <th className="px-4 py-3 font-medium">建立時間</th>
                  </tr>
                </thead>
                <tbody>
                  {recent.map((line) => (
                    <tr
                      key={line.id}
                      className="border-b border-zinc-200 last:border-0 hover:bg-zinc-50 transition-colors"
                    >
                      <td className="px-4 py-3 font-mono font-medium text-zinc-900">{line.code}</td>
                      <td className="px-4 py-3 text-zinc-900">{line.name}</td>
                      <td className="px-4 py-3 text-zinc-700">{line.contact ?? "-"}</td>
                      <td className="px-4 py-3">
                        <StatusBadge enabled={line.enabled} />
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-zinc-500">
                        {new Date(line.created_at).toLocaleString("zh-TW")}
                      </td>
                    </tr>
                  ))}
                  {recent.length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-4 py-10 text-center text-sm text-zinc-500">
                        尚無代理線資料
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {/* Mobile card list */}
            <div className="divide-y divide-zinc-200 md:hidden">
              {recent.length === 0 ? (
                <div className="px-4 py-10 text-center text-sm text-zinc-500">
                  尚無代理線資料
                </div>
              ) : (
                recent.map((line) => (
                  <div key={line.id} className="px-4 py-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-sm font-medium text-zinc-900">
                        {line.code}
                      </span>
                      <StatusBadge enabled={line.enabled} />
                    </div>
                    <div className="mt-1 text-sm text-zinc-900">{line.name}</div>
                    <div className="mt-1 text-xs text-zinc-600">
                      聯絡人：{line.contact ?? "-"}
                    </div>
                    <div className="mt-1 font-mono text-[11px] text-zinc-500">
                      {new Date(line.created_at).toLocaleString("zh-TW")}
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>
        </>
      )}
    </div>
  );
}

function LoadingBlock() {
  return (
    <div className="flex items-center justify-center rounded-lg border border-zinc-200 bg-white p-12 text-sm text-zinc-500">
      <span className="mr-3 inline-block h-4 w-4 animate-spin rounded-full border-2 border-zinc-300 border-t-zinc-900" />
      載入中...
    </div>
  );
}

function StatusBadge({ enabled }: { enabled: boolean }) {
  return enabled ? (
    <span className="inline-flex items-center gap-1.5 h-5 px-2 rounded-md bg-emerald-50 text-emerald-700 text-xs font-medium">
      <span className="h-1.5 w-1.5 rounded-full bg-emerald-600" />
      啟用中
    </span>
  ) : (
    <span className="inline-flex items-center gap-1.5 h-5 px-2 rounded-md bg-zinc-100 text-zinc-700 text-xs font-medium">
      <span className="h-1.5 w-1.5 rounded-full bg-zinc-400" />
      已停用
    </span>
  );
}
