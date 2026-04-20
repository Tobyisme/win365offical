"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import { apiFetch, ApiError } from "@/app/lib/api";
import type {
  AccessLogView,
  AgentLine,
  CursorList,
  Service,
  SSOMode,
} from "@/app/lib/types";

import { usePlatformAuth } from "../../components/AuthContext";

type SuccessFilter = "all" | "true" | "false";

const PAGE_LIMIT = 50;

const SSO_MODES: SSOMode[] = [
  "public",
  "query_token",
  "signed_url",
  "internal_jwt",
];

function formatDateTime(iso: string | null): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("zh-TW");
  } catch {
    return iso;
  }
}

function describeApiError(err: unknown, fallback: string): string {
  if (err instanceof ApiError) return err.message || fallback;
  return fallback;
}

export default function PlatformAuditPage() {
  const { token, isAuthed } = usePlatformAuth();

  const [rows, setRows] = useState<AccessLogView[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [agentLines, setAgentLines] = useState<AgentLine[]>([]);
  const [services, setServices] = useState<Service[]>([]);

  const [agentLineId, setAgentLineId] = useState<string>("");
  const [serviceId, setServiceId] = useState<string>("");
  const [userId, setUserId] = useState<string>("");
  const [successFilter, setSuccessFilter] = useState<SuccessFilter>("all");
  const [ssoMode, setSsoMode] = useState<string>("");
  const [fromDate, setFromDate] = useState<string>("");
  const [toDate, setToDate] = useState<string>("");

  const agentLineMap = useMemo(() => {
    const m = new Map<string, AgentLine>();
    for (const al of agentLines) m.set(al.id, al);
    return m;
  }, [agentLines]);

  const buildParams = useCallback(
    (cursor: string | null): URLSearchParams => {
      const p = new URLSearchParams();
      p.set("limit", String(PAGE_LIMIT));
      if (agentLineId) p.set("agent_line_id", agentLineId);
      if (serviceId) p.set("service_id", serviceId);
      if (userId.trim()) p.set("user_id", userId.trim());
      if (successFilter !== "all") p.set("success", successFilter);
      if (ssoMode) p.set("sso_mode", ssoMode);
      if (fromDate) p.set("from", fromDate);
      if (toDate) p.set("to", toDate);
      if (cursor) p.set("cursor", cursor);
      return p;
    },
    [agentLineId, serviceId, userId, successFilter, ssoMode, fromDate, toDate],
  );

  const fetchLogs = useCallback(
    async (opts: { append: boolean; cursor: string | null }) => {
      // `token` may be null under cookie-session auth; rely on `isAuthed`.
      if (!isAuthed) return;
      if (opts.append) setLoadingMore(true);
      else setLoading(true);
      setError(null);
      try {
        const params = buildParams(opts.cursor);
        const res = await apiFetch<CursorList<AccessLogView>>(
          `/api/v1/admin/audit/access-logs?${params.toString()}`,
          { token },
        );
        const items = res.data ?? [];
        setRows((prev) => (opts.append ? [...prev, ...items] : items));
        setNextCursor(res.next_cursor ?? null);
      } catch (err) {
        setError(describeApiError(err, "載入使用紀錄失敗"));
      } finally {
        if (opts.append) setLoadingMore(false);
        else setLoading(false);
      }
    },
    [isAuthed, token, buildParams],
  );

  useEffect(() => {
    if (!isAuthed) return;
    let cancelled = false;
    (async () => {
      try {
        const [alRes, svcRes] = await Promise.all([
          apiFetch<CursorList<AgentLine>>(
            "/api/v1/admin/agent-lines?limit=200",
            { token },
          ),
          apiFetch<{ data: Service[] }>("/api/v1/admin/services", { token }),
        ]);
        if (cancelled) return;
        setAgentLines(alRes.data ?? []);
        setServices(svcRes.data ?? []);
      } catch {
        // Non-fatal — filters still usable as free-text.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isAuthed, token]);

  useEffect(() => {
    if (!isAuthed) return;
    void fetchLogs({ append: false, cursor: null });
  }, [isAuthed, fetchLogs]);

  const resetFilters = () => {
    setAgentLineId("");
    setServiceId("");
    setUserId("");
    setSuccessFilter("all");
    setSsoMode("");
    setFromDate("");
    setToDate("");
  };

  return (
    <div className="space-y-5 sm:space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-zinc-900 sm:text-2xl">
          使用紀錄
        </h1>
        <p className="mt-1 text-xs text-zinc-600 sm:text-sm">
          所有服務啟動事件 · 跨代理線全域檢視
        </p>
      </div>

      <div className="grid gap-3 rounded-lg border border-zinc-200 bg-white p-3 sm:grid-cols-2 sm:p-4 lg:grid-cols-3 xl:grid-cols-4">
        <FilterField label="代理線">
          <select
            value={agentLineId}
            onChange={(e) => setAgentLineId(e.target.value)}
            className="h-10 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent sm:h-9"
          >
            <option value="">全部</option>
            {agentLines.map((al) => (
              <option key={al.id} value={al.id}>
                {al.code} · {al.name}
              </option>
            ))}
          </select>
        </FilterField>

        <FilterField label="服務">
          <select
            value={serviceId}
            onChange={(e) => setServiceId(e.target.value)}
            className="h-10 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent sm:h-9"
          >
            <option value="">全部</option>
            {services.map((s) => (
              <option key={s.id} value={s.id}>
                {s.code} · {s.name}
              </option>
            ))}
          </select>
        </FilterField>

        <FilterField label="User ID">
          <input
            type="text"
            value={userId}
            onChange={(e) => setUserId(e.target.value)}
            placeholder="uuid"
            className="h-10 w-full rounded-md border border-zinc-300 bg-white px-3 font-mono text-xs text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent sm:h-9"
          />
        </FilterField>

        <FilterField label="狀態">
          <div className="flex h-10 items-center gap-3 text-xs text-zinc-700 sm:h-9">
            {(["all", "true", "false"] as SuccessFilter[]).map((v) => (
              <label key={v} className="inline-flex items-center gap-1.5">
                <input
                  type="radio"
                  checked={successFilter === v}
                  onChange={() => setSuccessFilter(v)}
                  className="h-3.5 w-3.5"
                />
                {v === "all" ? "全部" : v === "true" ? "成功" : "失敗"}
              </label>
            ))}
          </div>
        </FilterField>

        <FilterField label="SSO 模式">
          <select
            value={ssoMode}
            onChange={(e) => setSsoMode(e.target.value)}
            className="h-10 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent sm:h-9"
          >
            <option value="">全部</option>
            {SSO_MODES.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </FilterField>

        <FilterField label="起始日">
          <input
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            className="h-10 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent sm:h-9"
          />
        </FilterField>

        <FilterField label="結束日">
          <input
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            className="h-10 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent sm:h-9"
          />
        </FilterField>

        <div className="flex gap-2 sm:col-span-2 lg:col-span-1 sm:items-end">
          <button
            type="button"
            disabled={loading}
            onClick={() => void fetchLogs({ append: false, cursor: null })}
            className="inline-flex h-10 flex-1 items-center justify-center rounded-md bg-zinc-900 px-4 text-sm font-medium text-white hover:bg-zinc-800 transition-colors disabled:opacity-60 sm:h-9 sm:flex-none"
          >
            {loading ? "處理中..." : "套用篩選"}
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={resetFilters}
            className="inline-flex h-10 flex-1 items-center justify-center rounded-md border border-zinc-200 bg-white px-4 text-sm font-medium text-zinc-700 hover:bg-zinc-100 transition-colors disabled:opacity-60 sm:h-9 sm:flex-none"
          >
            清除
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      <div className="rounded-lg border border-zinc-200 bg-white overflow-hidden">
        {/* Desktop table */}
        <div className="hidden overflow-x-auto md:block">
          <table className="w-full min-w-[1080px] text-left text-sm">
            <thead className="bg-zinc-50 border-b border-zinc-200 text-xs font-medium uppercase tracking-wider text-zinc-500">
              <tr>
                <th className="px-4 py-3 font-medium">時間</th>
                <th className="px-4 py-3 font-medium">用戶</th>
                <th className="px-4 py-3 font-medium">代理線</th>
                <th className="px-4 py-3 font-medium">服務</th>
                <th className="px-4 py-3 font-medium">SSO 模式</th>
                <th className="px-4 py-3 font-medium">狀態</th>
                <th className="px-4 py-3 font-medium">IP</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td
                    colSpan={7}
                    className="px-4 py-10 text-center text-sm text-zinc-500"
                  >
                    <span className="inline-flex items-center gap-2">
                      <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-zinc-300 border-t-zinc-900" />
                      載入中...
                    </span>
                  </td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td
                    colSpan={7}
                    className="px-4 py-10 text-center text-sm text-zinc-500"
                  >
                    沒有符合條件的紀錄
                  </td>
                </tr>
              ) : (
                rows.map((row) => {
                  const al = agentLineMap.get(row.agent_line_id);
                  return (
                    <tr
                      key={row.id}
                      className="border-b border-zinc-200 last:border-0 hover:bg-zinc-50 transition-colors"
                    >
                      <td className="px-4 py-3 font-mono text-xs text-zinc-700 whitespace-nowrap">
                        {formatDateTime(row.launched_at)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="text-zinc-900">
                          {row.user_display_name || "—"}
                        </div>
                        <div className="font-mono text-[11px] text-zinc-500">
                          {row.user_line_user_id}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs">
                        <span className="font-mono text-zinc-900">
                          {row.agent_line_code || al?.code || "—"}
                        </span>
                        <span className="ml-1 text-zinc-500">
                          {row.agent_line_name || al?.name || ""}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-xs">
                        <span className="font-mono text-zinc-900">
                          {row.service_code}
                        </span>
                        <span className="ml-1 text-zinc-500">
                          {row.service_name}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-xs text-zinc-700">
                        {row.sso_mode}
                      </td>
                      <td className="px-4 py-3">
                        {row.success ? (
                          <span className="inline-flex items-center gap-1.5 h-5 px-2 rounded-md bg-emerald-50 text-emerald-700 text-xs font-medium">
                            <span className="h-1.5 w-1.5 rounded-full bg-emerald-600" />
                            成功
                          </span>
                        ) : (
                          <div className="space-y-0.5">
                            <span className="inline-flex items-center gap-1.5 h-5 px-2 rounded-md bg-red-50 text-red-700 text-xs font-medium">
                              <span className="h-1.5 w-1.5 rounded-full bg-red-600" />
                              失敗
                            </span>
                            {row.error_code && (
                              <div className="font-mono text-[11px] text-red-700">
                                {row.error_code}
                              </div>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-zinc-600">
                        {row.ip ?? "—"}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Mobile card list */}
        <div className="divide-y divide-zinc-200 md:hidden">
          {loading ? (
            <div className="px-4 py-10 text-center text-sm text-zinc-500">
              <span className="inline-flex items-center gap-2">
                <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-zinc-300 border-t-zinc-900" />
                載入中...
              </span>
            </div>
          ) : rows.length === 0 ? (
            <div className="px-4 py-10 text-center text-sm text-zinc-500">
              沒有符合條件的紀錄
            </div>
          ) : (
            rows.map((row) => {
              const al = agentLineMap.get(row.agent_line_id);
              return (
                <div key={row.id} className="p-4 space-y-2">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-zinc-900">
                        {row.user_display_name || "—"}
                      </div>
                      <div className="truncate font-mono text-[11px] text-zinc-500">
                        {row.user_line_user_id}
                      </div>
                    </div>
                    {row.success ? (
                      <span className="inline-flex shrink-0 items-center gap-1.5 h-5 px-2 rounded-md bg-emerald-50 text-emerald-700 text-xs font-medium">
                        <span className="h-1.5 w-1.5 rounded-full bg-emerald-600" />
                        成功
                      </span>
                    ) : (
                      <span className="inline-flex shrink-0 items-center gap-1.5 h-5 px-2 rounded-md bg-red-50 text-red-700 text-xs font-medium">
                        <span className="h-1.5 w-1.5 rounded-full bg-red-600" />
                        失敗
                      </span>
                    )}
                  </div>

                  <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
                    <dt className="text-zinc-500">時間</dt>
                    <dd className="text-right font-mono text-zinc-700">
                      {formatDateTime(row.launched_at)}
                    </dd>
                    <dt className="text-zinc-500">代理線</dt>
                    <dd className="text-right text-zinc-700">
                      <span className="font-mono">
                        {row.agent_line_code || al?.code || "—"}
                      </span>
                      <span className="ml-1 text-zinc-500">
                        {row.agent_line_name || al?.name || ""}
                      </span>
                    </dd>
                    <dt className="text-zinc-500">服務</dt>
                    <dd className="text-right text-zinc-700">
                      <span className="font-mono">{row.service_code}</span>
                      <span className="ml-1 text-zinc-500">
                        {row.service_name}
                      </span>
                    </dd>
                    <dt className="text-zinc-500">SSO 模式</dt>
                    <dd className="text-right text-zinc-700">{row.sso_mode}</dd>
                    <dt className="text-zinc-500">IP</dt>
                    <dd className="text-right font-mono text-zinc-700">
                      {row.ip ?? "—"}
                    </dd>
                    {!row.success && row.error_code && (
                      <>
                        <dt className="text-zinc-500">錯誤代碼</dt>
                        <dd className="text-right font-mono text-red-700">
                          {row.error_code}
                        </dd>
                      </>
                    )}
                  </dl>
                </div>
              );
            })
          )}
        </div>

        <div className="flex flex-col items-stretch gap-2 border-t border-zinc-200 px-4 py-3 text-xs sm:flex-row sm:items-center sm:justify-between sm:px-5">
          <span className="text-zinc-500">
            已載入 {rows.length} 筆{nextCursor ? "（尚有更多）" : ""}
          </span>
          {nextCursor && (
            <button
              type="button"
              disabled={loadingMore}
              onClick={() =>
                void fetchLogs({ append: true, cursor: nextCursor })
              }
              className="inline-flex h-10 w-full items-center justify-center rounded-md border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-700 hover:bg-zinc-100 transition-colors disabled:opacity-60 sm:h-8 sm:w-auto"
            >
              {loadingMore ? "處理中..." : "載入更多"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function FilterField({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1">
      <label className="text-xs font-medium text-zinc-700">{label}</label>
      {children}
    </div>
  );
}
