"use client";

import { useCallback, useEffect, useState } from "react";

import { apiFetch, ApiError } from "@/app/lib/api";
import type {
  AccessLogView,
  CursorList,
  Service,
  User,
} from "@/app/lib/types";

import { useAgentAuth } from "../../components/AuthContext";

type SuccessFilter = "all" | "true" | "false";

const PAGE_LIMIT = 50;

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

export default function AgentAuditPage() {
  const { token, agentCode, isAuthed } = useAgentAuth();

  const [rows, setRows] = useState<AccessLogView[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [users, setUsers] = useState<User[]>([]);
  const [services, setServices] = useState<Service[]>([]);

  const [userQuery, setUserQuery] = useState<string>("");
  const [userId, setUserId] = useState<string>("");
  const [serviceIdInput, setServiceIdInput] = useState<string>("");
  const [successFilter, setSuccessFilter] = useState<SuccessFilter>("all");
  const [fromDate, setFromDate] = useState<string>("");
  const [toDate, setToDate] = useState<string>("");

  const buildParams = useCallback(
    (cursor: string | null): URLSearchParams => {
      const p = new URLSearchParams();
      p.set("limit", String(PAGE_LIMIT));
      if (userId) p.set("user_id", userId);
      if (serviceIdInput.trim()) p.set("service_id", serviceIdInput.trim());
      if (successFilter !== "all") p.set("success", successFilter);
      if (fromDate) p.set("from", fromDate);
      if (toDate) p.set("to", toDate);
      if (cursor) p.set("cursor", cursor);
      return p;
    },
    [userId, serviceIdInput, successFilter, fromDate, toDate],
  );

  const fetchLogs = useCallback(
    async (opts: { append: boolean; cursor: string | null }) => {
      // `token` may be null under cookie-session auth; rely on isAuthed+agentCode.
      if (!isAuthed || !agentCode) return;
      if (opts.append) setLoadingMore(true);
      else setLoading(true);
      setError(null);
      try {
        const params = buildParams(opts.cursor);
        const res = await apiFetch<CursorList<AccessLogView>>(
          `/api/v1/admin/agent/audit/access-logs?${params.toString()}`,
          { token, agentCode },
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
    [isAuthed, token, agentCode, buildParams],
  );

  useEffect(() => {
    if (!isAuthed || !agentCode) return;
    let cancelled = false;
    (async () => {
      try {
        const [usersRes, svcRes] = await Promise.all([
          apiFetch<CursorList<User>>("/api/v1/admin/users?limit=200", {
            token,
            agentCode,
          }),
          apiFetch<{ data: Service[] }>("/api/v1/admin/agent/services", {
            token,
            agentCode,
          }),
        ]);
        if (cancelled) return;
        setUsers(usersRes.data ?? []);
        setServices(svcRes.data ?? []);
      } catch {
        // non-fatal
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isAuthed, token, agentCode]);

  useEffect(() => {
    if (!isAuthed) return;
    void fetchLogs({ append: false, cursor: null });
  }, [isAuthed, fetchLogs]);

  const resetFilters = () => {
    setUserQuery("");
    setUserId("");
    setServiceIdInput("");
    setSuccessFilter("all");
    setFromDate("");
    setToDate("");
  };

  const filteredUsers = (() => {
    const q = userQuery.trim().toLowerCase();
    if (!q) return users.slice(0, 50);
    return users
      .filter((u) => {
        const name = (u.display_name ?? "").toLowerCase();
        const lid = (u.line_user_id ?? "").toLowerCase();
        return name.includes(q) || lid.includes(q);
      })
      .slice(0, 50);
  })();

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-zinc-900 sm:text-2xl">
          使用紀錄
        </h1>
        <p className="mt-1 text-xs text-zinc-600 sm:text-sm">
          本代理線所有服務啟動事件
        </p>
      </div>

      <div className="grid gap-3 rounded-lg border border-zinc-200 bg-white px-4 py-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        <FilterField label="用戶">
          <div className="flex flex-col gap-2">
            <input
              type="text"
              value={userQuery}
              onChange={(e) => setUserQuery(e.target.value)}
              placeholder="暱稱 / LINE ID 搜尋"
              className="h-10 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent sm:h-9"
            />
            <select
              value={userId}
              onChange={(e) => setUserId(e.target.value)}
              className="h-10 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent sm:h-9"
            >
              <option value="">全部用戶</option>
              {filteredUsers.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.display_name ?? "(未設定)"}
                </option>
              ))}
            </select>
          </div>
        </FilterField>

        <FilterField label="服務">
          <select
            value={serviceIdInput}
            onChange={(e) => setServiceIdInput(e.target.value)}
            className="h-10 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent sm:h-9"
          >
            <option value="">全部</option>
            {services.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </FilterField>

        <FilterField label="狀態">
          <div className="flex h-10 items-center gap-3 text-xs text-zinc-700 sm:h-9">
            {(["all", "true", "false"] as SuccessFilter[]).map((v) => (
              <label key={v} className="inline-flex items-center gap-1.5">
                <input
                  type="radio"
                  checked={successFilter === v}
                  onChange={() => setSuccessFilter(v)}
                  className="h-4 w-4 sm:h-3.5 sm:w-3.5"
                />
                {v === "all" ? "全部" : v === "true" ? "成功" : "失敗"}
              </label>
            ))}
          </div>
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

        <div className="flex gap-2 sm:col-span-2 lg:col-span-3 xl:col-span-1 xl:self-end">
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
          <table className="w-full min-w-[840px] text-left text-sm">
            <thead className="bg-zinc-50 border-b border-zinc-200 text-xs font-medium uppercase tracking-wider text-zinc-500">
              <tr>
                <th className="px-4 py-3 font-medium">時間</th>
                <th className="px-4 py-3 font-medium">用戶</th>
                <th className="px-4 py-3 font-medium">服務</th>
                <th className="px-4 py-3 font-medium">結果</th>
                <th className="px-4 py-3 font-medium">失敗原因</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td
                    colSpan={5}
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
                    colSpan={5}
                    className="px-4 py-10 text-center text-sm text-zinc-500"
                  >
                    沒有符合條件的紀錄
                  </td>
                </tr>
              ) : (
                rows.map((row) => {
                  const u = users.find((x) => x.id === row.user_id);
                  return (
                    <tr
                      key={row.id}
                      className="border-b border-zinc-200 last:border-0 hover:bg-zinc-50 transition-colors"
                    >
                      <td className="px-4 py-3 text-xs text-zinc-700 whitespace-nowrap">
                        {formatDateTime(row.launched_at)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2.5">
                          <span className="flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-full bg-zinc-100 text-[11px] font-semibold text-zinc-700">
                            {u?.picture_url ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={u.picture_url}
                                alt={row.user_display_name || "user"}
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              <span>
                                {(row.user_display_name || "?").slice(0, 1)}
                              </span>
                            )}
                          </span>
                          <span className="text-sm text-zinc-900">
                            {row.user_display_name || "—"}
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-sm text-zinc-900">
                        {row.service_name}
                      </td>
                      <td className="px-4 py-3">
                        {row.success ? (
                          <span className="inline-flex items-center gap-1.5 h-5 px-2 rounded-md bg-emerald-50 text-emerald-700 text-xs font-medium">
                            <span className="h-1.5 w-1.5 rounded-full bg-emerald-600" />
                            成功
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 h-5 px-2 rounded-md bg-red-50 text-red-700 text-xs font-medium">
                            <span className="h-1.5 w-1.5 rounded-full bg-red-600" />
                            失敗
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs text-zinc-600">
                        {row.success
                          ? "—"
                          : row.error_msg || row.error_code || "—"}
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
            <div className="flex items-center justify-center px-4 py-10 text-sm text-zinc-500">
              <span className="mr-2 inline-block h-4 w-4 animate-spin rounded-full border-2 border-zinc-300 border-t-zinc-900" />
              載入中...
            </div>
          ) : rows.length === 0 ? (
            <div className="px-4 py-10 text-center text-sm text-zinc-500">
              沒有符合條件的紀錄
            </div>
          ) : (
            rows.map((row) => {
              const u = users.find((x) => x.id === row.user_id);
              return (
                <div key={row.id} className="px-4 py-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-zinc-100 text-xs font-semibold text-zinc-700">
                        {u?.picture_url ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={u.picture_url}
                            alt={row.user_display_name || "user"}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <span>
                            {(row.user_display_name || "?").slice(0, 1)}
                          </span>
                        )}
                      </span>
                      <div className="min-w-0">
                        <div className="truncate text-sm font-medium text-zinc-900">
                          {row.user_display_name || "—"}
                        </div>
                        <div className="truncate text-xs text-zinc-600">
                          {row.service_name}
                        </div>
                      </div>
                    </div>
                    {row.success ? (
                      <span className="shrink-0 inline-flex items-center gap-1.5 h-5 px-2 rounded-md bg-emerald-50 text-emerald-700 text-xs font-medium">
                        <span className="h-1.5 w-1.5 rounded-full bg-emerald-600" />
                        成功
                      </span>
                    ) : (
                      <span className="shrink-0 inline-flex items-center gap-1.5 h-5 px-2 rounded-md bg-red-50 text-red-700 text-xs font-medium">
                        <span className="h-1.5 w-1.5 rounded-full bg-red-600" />
                        失敗
                      </span>
                    )}
                  </div>
                  <div className="mt-1.5 font-mono text-[11px] text-zinc-500">
                    {formatDateTime(row.launched_at)}
                  </div>
                  {!row.success && (row.error_msg || row.error_code) && (
                    <div className="mt-1 text-xs text-red-700">
                      {row.error_msg || row.error_code}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        <div className="flex flex-col gap-2 border-t border-zinc-200 px-4 py-3 text-xs sm:flex-row sm:items-center sm:justify-between sm:px-5">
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
              className="inline-flex items-center justify-center h-10 w-full px-3 rounded-md border border-zinc-200 bg-white text-xs font-medium text-zinc-700 hover:bg-zinc-100 transition-colors disabled:opacity-60 sm:h-8 sm:w-auto"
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
