"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { apiFetch, ApiError } from "@/app/lib/api";
import type {
  AgentLine,
  CursorList,
  PlatformUserView,
} from "@/app/lib/types";

import { usePlatformAuth } from "../../components/AuthContext";
import UserDetailModal from "./UserDetailModal";
import UserFilters, { type EnabledFilter } from "./UserFilters";

const PAGE_LIMIT = 50;

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("zh-TW");
  } catch {
    return iso;
  }
}

export default function PlatformUsersPage() {
  const { token, isAuthed } = usePlatformAuth();

  const [users, setUsers] = useState<PlatformUserView[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [agentLines, setAgentLines] = useState<AgentLine[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [agentLineId, setAgentLineId] = useState<string>("");
  const [enabled, setEnabled] = useState<EnabledFilter>("all");
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");

  const [detail, setDetail] = useState<PlatformUserView | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const fetchSeq = useRef(0);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search.trim()), 300);
    return () => clearTimeout(t);
  }, [search]);

  const buildParams = useCallback(
    (cursor: string | null): URLSearchParams => {
      const p = new URLSearchParams();
      p.set("limit", String(PAGE_LIMIT));
      if (agentLineId) p.set("agent_line_id", agentLineId);
      if (enabled === "enabled") p.set("enabled", "true");
      if (enabled === "disabled") p.set("enabled", "false");
      if (debouncedSearch) p.set("search", debouncedSearch);
      if (cursor) p.set("cursor", cursor);
      return p;
    },
    [agentLineId, enabled, debouncedSearch],
  );

  const fetchFirstPage = useCallback(async () => {
    // `token` may be null under cookie-session auth; rely on `isAuthed`.
    if (!isAuthed) return;
    const seq = ++fetchSeq.current;
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<CursorList<PlatformUserView>>(
        `/api/v1/admin/platform/users?${buildParams(null).toString()}`,
        { token },
      );
      if (seq !== fetchSeq.current) return;
      setUsers(res.data ?? []);
      setNextCursor(res.next_cursor ?? null);
    } catch (err) {
      if (seq !== fetchSeq.current) return;
      setError(err instanceof ApiError ? err.message : "載入用戶清單失敗");
      setUsers([]);
      setNextCursor(null);
    } finally {
      if (seq === fetchSeq.current) setLoading(false);
    }
  }, [isAuthed, token, buildParams]);

  const fetchNextPage = useCallback(async () => {
    if (!isAuthed || !nextCursor || loadingMore) return;
    setLoadingMore(true);
    setError(null);
    try {
      const res = await apiFetch<CursorList<PlatformUserView>>(
        `/api/v1/admin/platform/users?${buildParams(nextCursor).toString()}`,
        { token },
      );
      setUsers((prev) => [...prev, ...(res.data ?? [])]);
      setNextCursor(res.next_cursor ?? null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "載入更多失敗");
    } finally {
      setLoadingMore(false);
    }
  }, [isAuthed, token, nextCursor, loadingMore, buildParams]);

  useEffect(() => {
    if (!isAuthed) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await apiFetch<CursorList<AgentLine>>(
          "/api/v1/admin/agent-lines?limit=200",
          { token },
        );
        if (!cancelled) setAgentLines(res.data ?? []);
      } catch {
        // Non-fatal: dropdown can render empty.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isAuthed, token]);

  useEffect(() => {
    if (!isAuthed) return;
    void fetchFirstPage();
  }, [isAuthed, fetchFirstPage]);

  const agentLineMap = useMemo(() => {
    const m = new Map<string, AgentLine>();
    for (const al of agentLines) m.set(al.id, al);
    return m;
  }, [agentLines]);

  const handleToggleEnabled = async (user: PlatformUserView) => {
    if (!isAuthed) return;
    setBusyId(user.id);
    try {
      const updated = await apiFetch<PlatformUserView>(
        `/api/v1/admin/platform/users/${user.id}`,
        {
          method: "PATCH",
          token,
          body: { enabled: !user.enabled },
        },
      );
      setUsers((prev) => prev.map((u) => (u.id === updated.id ? updated : u)));
      if (detail && detail.id === updated.id) setDetail(updated);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "更新失敗");
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (user: PlatformUserView) => {
    if (!isAuthed) return;
    const name = user.display_name || user.line_user_id;
    const ok = window.confirm(
      `確定要永久刪除「${name}」嗎？\n\n此操作會一併清除該用戶的服務授權與使用紀錄，且無法復原。`,
    );
    if (!ok) return;
    setBusyId(user.id);
    setError(null);
    try {
      await apiFetch(`/api/v1/admin/platform/users/${user.id}`, {
        method: "DELETE",
        token,
      });
      setUsers((prev) => prev.filter((u) => u.id !== user.id));
      if (detail && detail.id === user.id) setDetail(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "刪除失敗");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-zinc-900 sm:text-2xl">
            用戶管理
          </h1>
          <p className="mt-1 text-xs text-zinc-600 sm:text-sm">
            所有代理線的 LINE 綁定用戶一覽 · 可依代理線、狀態與關鍵字篩選
          </p>
        </div>
      </div>

      <UserFilters
        agentLines={agentLines}
        agentLineId={agentLineId}
        setAgentLineId={setAgentLineId}
        enabled={enabled}
        setEnabled={setEnabled}
        search={search}
        setSearch={setSearch}
      />

      {error && (
        <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      <div className="rounded-lg border border-zinc-200 bg-white overflow-hidden">
        {/* Desktop table */}
        <div className="hidden overflow-x-auto md:block">
          <table className="w-full min-w-[960px] text-left text-sm">
            <thead className="bg-zinc-50 border-b border-zinc-200 text-xs font-medium uppercase tracking-wider text-zinc-500">
              <tr>
                <th className="px-4 py-3 font-medium">顯示名稱</th>
                <th className="px-4 py-3 font-medium">LINE ID</th>
                <th className="px-4 py-3 font-medium">綁定代理線</th>
                <th className="px-4 py-3 font-medium">狀態</th>
                <th className="px-4 py-3 font-medium">綁定時間</th>
                <th className="px-4 py-3 font-medium">最後更新</th>
                <th className="px-4 py-3 text-right font-medium">操作</th>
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
              ) : users.length === 0 ? (
                <tr>
                  <td
                    colSpan={7}
                    className="px-4 py-10 text-center text-sm text-zinc-500"
                  >
                    尚無符合條件的用戶
                  </td>
                </tr>
              ) : (
                users.map((u) => {
                  const busy = busyId === u.id;
                  const displayName = u.display_name || "(未命名)";
                  const al = u.agent_line_id
                    ? agentLineMap.get(u.agent_line_id)
                    : null;
                  return (
                    <tr
                      key={u.id}
                      className="border-b border-zinc-200 last:border-0 hover:bg-zinc-50 transition-colors"
                    >
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          <div className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-zinc-100 text-[10px] font-semibold text-zinc-500">
                            {u.picture_url ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={u.picture_url}
                                alt={displayName}
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              <span>
                                {displayName.slice(0, 1).toUpperCase()}
                              </span>
                            )}
                          </div>
                          <span className="truncate text-zinc-900">
                            {displayName}
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-zinc-700">
                        {u.line_user_id}
                      </td>
                      <td className="px-4 py-3 text-xs">
                        {u.agent_line_id ? (
                          <>
                            <span className="font-mono text-zinc-900">
                              {u.agent_line_code ||
                                al?.code ||
                                u.agent_line_id.slice(0, 8)}
                            </span>
                            <span className="ml-1 text-zinc-500">
                              {u.agent_line_name || al?.name || ""}
                            </span>
                          </>
                        ) : (
                          <span className="text-zinc-400">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {u.enabled ? (
                          <span className="inline-flex items-center gap-1.5 h-5 px-2 rounded-md bg-emerald-50 text-emerald-700 text-xs font-medium">
                            <span className="h-1.5 w-1.5 rounded-full bg-emerald-600" />
                            啟用
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 h-5 px-2 rounded-md bg-zinc-100 text-zinc-700 text-xs font-medium">
                            <span className="h-1.5 w-1.5 rounded-full bg-zinc-400" />
                            停用
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-zinc-500">
                        {formatDateTime(u.bound_at)}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-zinc-500">
                        {formatDateTime(u.updated_at)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => setDetail(u)}
                            disabled={busy}
                            className="inline-flex items-center h-8 px-3 rounded-md text-sm font-medium text-zinc-700 hover:bg-zinc-100 transition-colors disabled:opacity-50"
                          >
                            詳情
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleEnabled(u)}
                            disabled={busy}
                            className={
                              u.enabled
                                ? "inline-flex items-center h-8 px-3 rounded-md text-sm font-medium text-amber-700 hover:bg-amber-50 transition-colors disabled:opacity-50"
                                : "inline-flex items-center h-8 px-3 rounded-md text-sm font-medium text-emerald-700 hover:bg-emerald-50 transition-colors disabled:opacity-50"
                            }
                          >
                            {busy ? "處理中..." : u.enabled ? "停用" : "啟用"}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(u)}
                            disabled={busy}
                            className="inline-flex items-center h-8 px-3 rounded-md text-sm font-medium text-red-700 hover:bg-red-50 transition-colors disabled:opacity-50"
                          >
                            刪除
                          </button>
                        </div>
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
          ) : users.length === 0 ? (
            <div className="px-4 py-10 text-center text-sm text-zinc-500">
              尚無符合條件的用戶
            </div>
          ) : (
            users.map((u) => {
              const busy = busyId === u.id;
              const displayName = u.display_name || "(未命名)";
              const al = u.agent_line_id
                ? agentLineMap.get(u.agent_line_id)
                : null;
              return (
                <div key={u.id} className="px-4 py-3">
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-zinc-100 text-xs font-semibold text-zinc-500">
                      {u.picture_url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={u.picture_url}
                          alt={displayName}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <span>{displayName.slice(0, 1).toUpperCase()}</span>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium text-zinc-900">
                        {displayName}
                      </div>
                      <div className="truncate font-mono text-[11px] text-zinc-500">
                        {u.line_user_id}
                      </div>
                    </div>
                    {u.enabled ? (
                      <span className="inline-flex items-center gap-1.5 h-5 px-2 rounded-md bg-emerald-50 text-emerald-700 text-xs font-medium">
                        <span className="h-1.5 w-1.5 rounded-full bg-emerald-600" />
                        啟用
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 h-5 px-2 rounded-md bg-zinc-100 text-zinc-700 text-xs font-medium">
                        <span className="h-1.5 w-1.5 rounded-full bg-zinc-400" />
                        停用
                      </span>
                    )}
                  </div>

                  <dl className="mt-3 grid grid-cols-1 gap-1.5 text-xs">
                    <div className="flex items-start justify-between gap-3">
                      <dt className="shrink-0 text-zinc-500">代理線</dt>
                      <dd className="min-w-0 flex-1 text-right">
                        {u.agent_line_id ? (
                          <>
                            <span className="font-mono text-zinc-900">
                              {u.agent_line_code ||
                                al?.code ||
                                u.agent_line_id.slice(0, 8)}
                            </span>
                            <span className="ml-1 text-zinc-500">
                              {u.agent_line_name || al?.name || ""}
                            </span>
                          </>
                        ) : (
                          <span className="text-zinc-400">—</span>
                        )}
                      </dd>
                    </div>
                    <div className="flex items-start justify-between gap-3">
                      <dt className="shrink-0 text-zinc-500">綁定時間</dt>
                      <dd className="min-w-0 flex-1 text-right font-mono text-zinc-700">
                        {formatDateTime(u.bound_at)}
                      </dd>
                    </div>
                    <div className="flex items-start justify-between gap-3">
                      <dt className="shrink-0 text-zinc-500">最後更新</dt>
                      <dd className="min-w-0 flex-1 text-right font-mono text-zinc-700">
                        {formatDateTime(u.updated_at)}
                      </dd>
                    </div>
                  </dl>

                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setDetail(u)}
                      disabled={busy}
                      className="inline-flex h-10 flex-1 items-center justify-center rounded-md border border-zinc-300 bg-white px-3 text-sm font-medium text-zinc-700 hover:bg-zinc-50 transition-colors disabled:opacity-50"
                    >
                      詳情
                    </button>
                    <button
                      type="button"
                      onClick={() => handleToggleEnabled(u)}
                      disabled={busy}
                      className={
                        u.enabled
                          ? "inline-flex h-10 flex-1 items-center justify-center rounded-md border border-amber-200 bg-amber-50 px-3 text-sm font-medium text-amber-700 hover:bg-amber-100 transition-colors disabled:opacity-50"
                          : "inline-flex h-10 flex-1 items-center justify-center rounded-md border border-emerald-200 bg-emerald-50 px-3 text-sm font-medium text-emerald-700 hover:bg-emerald-100 transition-colors disabled:opacity-50"
                      }
                    >
                      {busy ? "處理中..." : u.enabled ? "停用" : "啟用"}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(u)}
                      disabled={busy}
                      className="inline-flex h-10 flex-1 items-center justify-center rounded-md border border-red-200 bg-red-50 px-3 text-sm font-medium text-red-700 hover:bg-red-100 transition-colors disabled:opacity-50"
                    >
                      刪除
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {nextCursor && !loading && (
          <div className="flex justify-center border-t border-zinc-200 bg-zinc-50 px-4 py-3">
            <button
              type="button"
              onClick={fetchNextPage}
              disabled={loadingMore}
              className="inline-flex h-8 items-center rounded-md border border-zinc-300 bg-white px-4 text-xs font-medium text-zinc-700 hover:bg-zinc-100 transition-colors disabled:opacity-50"
            >
              {loadingMore ? "載入中..." : "載入更多"}
            </button>
          </div>
        )}
      </div>

      {detail && (
        <UserDetailModal user={detail} onClose={() => setDetail(null)} />
      )}
    </div>
  );
}
