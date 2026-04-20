"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { apiFetch, ApiError } from "@/app/lib/api";
import type { Service, User, UserServiceAccess } from "@/app/lib/types";
import { useAgentAuth } from "../../components/AuthContext";

type UsersListResponse = {
  data: User[];
  next_cursor: string | null;
};

type EntitlementsResponse =
  | { data: UserServiceAccess[] }
  | UserServiceAccess[];

type StatusFilter = "all" | "enabled" | "disabled";

const PAGE_LIMIT = 20;

function formatDateTime(iso: string | null): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("zh-TW");
  } catch {
    return iso;
  }
}

function normalizeEntitlements(
  res: EntitlementsResponse,
): UserServiceAccess[] {
  if (Array.isArray(res)) return res;
  return res.data ?? [];
}

function describeApiError(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    if (err.status === 404) {
      return "使用者不存在或不屬於此代理線";
    }
    return err.message || fallback;
  }
  return fallback;
}

export default function AgentUsersPage() {
  const { token, agentCode, isAuthed } = useAgentAuth();
  const [users, setUsers] = useState<User[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [listError, setListError] = useState<string | null>(null);

  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");

  const [services, setServices] = useState<Service[]>([]);
  const [entMap, setEntMap] = useState<Map<string, UserServiceAccess[]>>(
    new Map(),
  );

  const [selected, setSelected] = useState<User | null>(null);
  const [modalEntitlements, setModalEntitlements] = useState<
    UserServiceAccess[]
  >([]);
  const [modalLoading, setModalLoading] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const loadEntitlementsForUsers = useCallback(
    async (list: User[]) => {
      // `token` may be null under cookie-session auth; rely on isAuthed+agentCode.
      if (!isAuthed || !agentCode || list.length === 0) return;
      try {
        const results = await Promise.all(
          list.map((u) =>
            apiFetch<EntitlementsResponse>(
              `/api/v1/admin/users/${u.id}/entitlements`,
              { token, agentCode },
            )
              .then((res) => ({ id: u.id, items: normalizeEntitlements(res) }))
              .catch(() => ({ id: u.id, items: [] as UserServiceAccess[] })),
          ),
        );
        setEntMap((prev) => {
          const next = new Map(prev);
          for (const r of results) {
            next.set(r.id, r.items);
          }
          return next;
        });
      } catch {
        // swallow — counts will fall back to "—"
      }
    },
    [isAuthed, token, agentCode],
  );

  const fetchUsers = useCallback(
    async (opts: { append: boolean; cursor?: string | null }) => {
      if (!isAuthed || !agentCode) return;
      const params = new URLSearchParams();
      params.set("limit", String(PAGE_LIMIT));
      if (query.trim()) params.set("q", query.trim());
      if (status !== "all") params.set("status", status);
      if (opts.append && opts.cursor) params.set("cursor", opts.cursor);

      if (opts.append) {
        setLoadingMore(true);
      } else {
        setLoading(true);
      }
      setListError(null);

      try {
        const res = await apiFetch<UsersListResponse>(
          `/api/v1/admin/users?${params.toString()}`,
          { token, agentCode },
        );
        const rows = res.data ?? [];
        if (opts.append) {
          setUsers((prev) => [...prev, ...rows]);
        } else {
          setUsers(rows);
          setEntMap(new Map());
        }
        setNextCursor(res.next_cursor ?? null);
        void loadEntitlementsForUsers(rows);
      } catch (err) {
        setListError(describeApiError(err, "無法載入用戶列表"));
      } finally {
        if (opts.append) {
          setLoadingMore(false);
        } else {
          setLoading(false);
        }
      }
    },
    [isAuthed, token, agentCode, query, status, loadEntitlementsForUsers],
  );

  useEffect(() => {
    if (!isAuthed) return;
    void fetchUsers({ append: false });
  }, [isAuthed, fetchUsers]);

  useEffect(() => {
    if (!isAuthed || !agentCode) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await apiFetch<{ data: Service[] }>(
          "/api/v1/admin/agent/services",
          { token, agentCode },
        );
        if (!cancelled) setServices(res.data ?? []);
      } catch {
        // silent
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isAuthed, token, agentCode]);

  const serviceById = useMemo(
    () => new Map(services.map((s) => [s.id, s])),
    [services],
  );

  useEffect(() => {
    if (!selected) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeModal();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected]);

  const openModal = async (user: User) => {
    if (!isAuthed || !agentCode) return;
    setSelected(user);
    setModalEntitlements([]);
    setModalError(null);
    setActionError(null);
    setModalLoading(true);
    try {
      const res = await apiFetch<EntitlementsResponse>(
        `/api/v1/admin/users/${user.id}/entitlements`,
        { token, agentCode },
      );
      const items = normalizeEntitlements(res);
      setModalEntitlements(items);
      setEntMap((prev) => {
        const next = new Map(prev);
        next.set(user.id, items);
        return next;
      });
    } catch (err) {
      setModalError(describeApiError(err, "無法載入授權資料"));
    } finally {
      setModalLoading(false);
    }
  };

  const closeModal = () => {
    setSelected(null);
    setModalEntitlements([]);
    setModalError(null);
    setActionError(null);
    setPendingAction(null);
  };

  const refreshSelectedUser = async (id: string): Promise<User | null> => {
    if (!isAuthed || !agentCode) return null;
    try {
      const fresh = await apiFetch<User>(`/api/v1/admin/users/${id}`, {
        token,
        agentCode,
      });
      setSelected(fresh);
      setUsers((prev) => prev.map((u) => (u.id === id ? fresh : u)));
      return fresh;
    } catch {
      return null;
    }
  };

  const toggleEnabled = async (user: User, nextEnabled: boolean) => {
    if (!isAuthed || !agentCode) return;
    setPendingAction("toggle");
    setActionError(null);
    try {
      await apiFetch<User>(`/api/v1/admin/users/${user.id}`, {
        method: "PATCH",
        token,
        agentCode,
        body: { enabled: nextEnabled },
      });
      await refreshSelectedUser(user.id);
    } catch (err) {
      setActionError(describeApiError(err, "更新用戶狀態失敗"));
    } finally {
      setPendingAction(null);
    }
  };

  const toggleServiceForUser = async (
    service: Service,
    currentEnabled: boolean,
  ) => {
    if (!selected || !isAuthed || !agentCode) return;
    const nextEnabled = !currentEnabled;
    setPendingAction(`svc:${service.id}`);
    setActionError(null);
    try {
      await apiFetch<UserServiceAccess>(
        `/api/v1/admin/users/${selected.id}/services`,
        {
          method: "POST",
          token,
          agentCode,
          body: {
            service_id: service.id,
            enabled: nextEnabled,
          },
        },
      );
      const res = await apiFetch<EntitlementsResponse>(
        `/api/v1/admin/users/${selected.id}/entitlements`,
        { token, agentCode },
      );
      const items = normalizeEntitlements(res);
      setModalEntitlements(items);
      setEntMap((prev) => {
        const next = new Map(prev);
        next.set(selected.id, items);
        return next;
      });
    } catch (err) {
      setActionError(describeApiError(err, "更新服務授權失敗"));
    } finally {
      setPendingAction(null);
    }
  };

  const busy = pendingAction !== null;

  const enabledServiceNames = (
    userId: string,
  ): { loading: boolean; names: string[] } => {
    const list = entMap.get(userId);
    if (!list) return { loading: true, names: [] };
    const names = list
      .filter((e) => e.enabled)
      .map((e) => serviceById.get(e.service_id)?.name ?? "")
      .filter(Boolean);
    return { loading: false, names };
  };

  const modalEntByServiceId = useMemo(
    () => new Map(modalEntitlements.map((e) => [e.service_id, e])),
    [modalEntitlements],
  );

  return (
    <div className="space-y-5">
      <header className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold text-zinc-900 sm:text-2xl">用戶管理</h1>
          <p className="text-xs text-zinc-600 sm:text-sm">
            本代理線底下的綁定用戶與服務授權
          </p>
        </div>
        <div className="text-xs text-zinc-500">
          目前載入{" "}
          <span className="font-semibold text-zinc-900">{users.length}</span>{" "}
          位用戶
        </div>
      </header>

      <section className="flex flex-col gap-3 rounded-lg border border-zinc-200 bg-white p-3 sm:flex-row sm:flex-wrap sm:items-center">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void fetchUsers({ append: false });
          }}
          className="flex flex-1 min-w-0 items-center gap-2 rounded-md border border-zinc-300 bg-white px-3 h-10 sm:h-9"
        >
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜尋暱稱或 LINE ID"
            className="flex-1 min-w-0 bg-transparent text-sm text-zinc-900 placeholder:text-zinc-400 outline-none"
          />
          <button
            type="submit"
            className="shrink-0 text-xs font-medium text-zinc-700 hover:text-zinc-900"
          >
            搜尋
          </button>
        </form>
        <div className="flex gap-1 rounded-md border border-zinc-200 bg-white p-1 self-start sm:self-auto">
          {(["all", "enabled", "disabled"] as const).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setStatus(s)}
              className={[
                "rounded-sm px-3 py-1.5 text-xs font-medium transition-colors sm:py-1",
                status === s
                  ? "bg-zinc-900 text-white"
                  : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900",
              ].join(" ")}
            >
              {s === "all" ? "全部" : s === "enabled" ? "啟用" : "停用"}
            </button>
          ))}
        </div>
      </section>

      {listError && (
        <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          {listError}
        </div>
      )}

      <section className="rounded-lg border border-zinc-200 bg-white overflow-hidden">
        {/* Desktop table */}
        <div className="hidden overflow-x-auto md:block">
          <table className="w-full min-w-[820px] text-sm">
            <thead className="bg-zinc-50 border-b border-zinc-200 text-xs font-medium text-zinc-500 uppercase tracking-wider">
              <tr>
                <th className="px-4 py-3 text-left">用戶</th>
                <th className="px-4 py-3 text-left">綁定時間</th>
                <th className="px-4 py-3 text-left">啟用服務</th>
                <th className="px-4 py-3 text-left">狀態</th>
                <th className="px-4 py-3 text-right w-10"></th>
              </tr>
            </thead>
            <tbody>
              {loading && (
                <tr>
                  <td
                    colSpan={5}
                    className="px-4 py-12 text-center text-xs text-zinc-500"
                  >
                    處理中...
                  </td>
                </tr>
              )}
              {!loading &&
                users.map((u) => {
                  const { loading: entLoading, names } = enabledServiceNames(
                    u.id,
                  );
                  return (
                    <tr
                      key={u.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => void openModal(u)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          void openModal(u);
                        }
                      }}
                      className="border-b border-zinc-200 last:border-0 hover:bg-zinc-50 cursor-pointer focus:bg-zinc-50 focus:outline-none"
                    >
                      <td className="px-4 py-3 text-sm text-zinc-900">
                        <div className="flex items-center gap-3">
                          <span className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full bg-zinc-100 text-xs font-semibold text-zinc-700">
                            {u.picture_url ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={u.picture_url}
                                alt={u.display_name ?? "user"}
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              <span>{(u.display_name ?? "?").slice(0, 1)}</span>
                            )}
                          </span>
                          <div className="font-medium text-zinc-900">
                            {u.display_name ?? "(未設定)"}
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs text-zinc-600">
                        {formatDateTime(u.bound_at)}
                      </td>
                      <td className="px-4 py-3 text-xs text-zinc-700 max-w-[280px]">
                        {entLoading ? (
                          <span className="text-zinc-400">—</span>
                        ) : names.length === 0 ? (
                          <span className="text-zinc-400">無</span>
                        ) : (
                          <div className="flex flex-wrap gap-1">
                            {names.map((n) => (
                              <span
                                key={n}
                                className="inline-flex items-center h-5 px-2 rounded-md bg-zinc-100 text-zinc-700 text-[11px] font-medium"
                              >
                                {n}
                              </span>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {u.enabled ? (
                          <span className="inline-flex items-center gap-1.5 h-5 px-2 rounded-md bg-emerald-50 text-emerald-700 text-xs font-medium">
                            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                            啟用
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 h-5 px-2 rounded-md bg-zinc-100 text-zinc-600 text-xs font-medium">
                            <span className="h-1.5 w-1.5 rounded-full bg-zinc-400" />
                            停用
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <svg
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          className="ml-auto size-4 text-zinc-400"
                          aria-hidden
                        >
                          <path d="m9 18 6-6-6-6" />
                        </svg>
                      </td>
                    </tr>
                  );
                })}
              {!loading && users.length === 0 && (
                <tr>
                  <td
                    colSpan={5}
                    className="px-4 py-12 text-center text-sm text-zinc-500"
                  >
                    沒有符合條件的用戶
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Mobile card list */}
        <div className="divide-y divide-zinc-200 md:hidden">
          {loading ? (
            <div className="px-4 py-12 text-center text-xs text-zinc-500">
              處理中...
            </div>
          ) : users.length === 0 ? (
            <div className="px-4 py-12 text-center text-sm text-zinc-500">
              沒有符合條件的用戶
            </div>
          ) : (
            users.map((u) => {
              const { loading: entLoading, names } = enabledServiceNames(u.id);
              return (
                <button
                  key={u.id}
                  type="button"
                  onClick={() => void openModal(u)}
                  className="flex w-full flex-col gap-2 px-4 py-3 text-left hover:bg-zinc-50 focus:bg-zinc-50 focus:outline-none"
                >
                  <div className="flex items-center gap-3">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-zinc-100 text-sm font-semibold text-zinc-700">
                      {u.picture_url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={u.picture_url}
                          alt={u.display_name ?? "user"}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <span>{(u.display_name ?? "?").slice(0, 1)}</span>
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium text-zinc-900">
                        {u.display_name ?? "(未設定)"}
                      </div>
                      <div className="font-mono text-[11px] text-zinc-500">
                        {formatDateTime(u.bound_at)}
                      </div>
                    </div>
                    {u.enabled ? (
                      <span className="shrink-0 inline-flex items-center gap-1.5 h-5 px-2 rounded-md bg-emerald-50 text-emerald-700 text-xs font-medium">
                        <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                        啟用
                      </span>
                    ) : (
                      <span className="shrink-0 inline-flex items-center gap-1.5 h-5 px-2 rounded-md bg-zinc-100 text-zinc-600 text-xs font-medium">
                        <span className="h-1.5 w-1.5 rounded-full bg-zinc-400" />
                        停用
                      </span>
                    )}
                  </div>
                  <div className="text-xs">
                    <span className="mr-2 text-zinc-500">已啟用：</span>
                    {entLoading ? (
                      <span className="text-zinc-400">—</span>
                    ) : names.length === 0 ? (
                      <span className="text-zinc-400">無</span>
                    ) : (
                      <span className="inline-flex flex-wrap gap-1 align-middle">
                        {names.map((n) => (
                          <span
                            key={n}
                            className="inline-flex items-center h-5 px-2 rounded-md bg-zinc-100 text-zinc-700 text-[11px] font-medium"
                          >
                            {n}
                          </span>
                        ))}
                      </span>
                    )}
                  </div>
                </button>
              );
            })
          )}
        </div>

        {nextCursor && (
          <div className="flex justify-center border-t border-zinc-200 p-3">
            <button
              type="button"
              disabled={loadingMore}
              onClick={() =>
                void fetchUsers({ append: true, cursor: nextCursor })
              }
              className="inline-flex items-center justify-center gap-2 h-10 w-full px-3 rounded-md border border-zinc-200 bg-white text-xs font-medium text-zinc-700 hover:bg-zinc-100 transition-colors disabled:opacity-60 sm:h-8 sm:w-auto"
            >
              {loadingMore ? "處理中..." : "載入更多"}
            </button>
          </div>
        )}
      </section>

      {selected && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-black/50 backdrop-blur-sm"
            onClick={closeModal}
            aria-hidden
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="user-modal-title"
            className="relative z-10 w-full max-w-lg max-h-[90vh] overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-2xl flex flex-col"
          >
            <div className="flex items-start justify-between gap-2 border-b border-zinc-200 px-4 py-3 sm:px-6 sm:py-4">
              <div className="flex items-center gap-2 sm:gap-3 min-w-0">
                <span className="flex h-10 w-10 sm:h-11 sm:w-11 shrink-0 items-center justify-center overflow-hidden rounded-full bg-zinc-100 text-base font-semibold text-zinc-700">
                  {selected.picture_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={selected.picture_url}
                      alt={selected.display_name ?? "user"}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <span>{(selected.display_name ?? "?").slice(0, 1)}</span>
                  )}
                </span>
                <div className="min-w-0">
                  <h2
                    id="user-modal-title"
                    className="truncate text-sm font-semibold text-zinc-900 sm:text-base"
                  >
                    {selected.display_name ?? "(未設定)"}
                  </h2>
                  <div className="text-[11px] text-zinc-500">
                    綁定於 {formatDateTime(selected.bound_at)}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={closeModal}
                aria-label="關閉"
                className="shrink-0 h-10 px-3 rounded-md text-sm font-medium text-zinc-700 hover:bg-zinc-100 sm:h-8"
              >
                關閉
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4 sm:px-6 sm:py-5 sm:space-y-5">
              {actionError && (
                <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {actionError}
                </div>
              )}
              {modalError && (
                <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {modalError}
                </div>
              )}

              <div>
                <div className="mb-2 flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-zinc-900">
                    服務授權
                  </h3>
                  <span className="text-[11px] text-zinc-500">
                    共 {services.length} 項
                  </span>
                </div>

                {modalLoading ? (
                  <div className="rounded-md border border-zinc-200 bg-zinc-50 px-3 py-6 text-center text-xs text-zinc-500">
                    處理中...
                  </div>
                ) : services.length === 0 ? (
                  <div className="rounded-md border border-dashed border-zinc-300 bg-zinc-50 px-3 py-6 text-center text-xs text-zinc-500">
                    尚無可用服務
                  </div>
                ) : (
                  <ul className="space-y-2">
                    {services.map((svc) => {
                      const ent = modalEntByServiceId.get(svc.id);
                      const enabled = !!ent?.enabled;
                      const isPending = pendingAction === `svc:${svc.id}`;
                      return (
                        <li
                          key={svc.id}
                          className="flex items-center justify-between rounded-md border border-zinc-200 bg-white px-3 py-2.5 text-sm"
                        >
                          <div className="min-w-0">
                            <div className="truncate font-medium text-zinc-900">
                              {svc.name}
                            </div>
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={enabled}
                            disabled={busy}
                            onClick={() => void toggleServiceForUser(svc, enabled)}
                            className={[
                              "relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-60",
                              enabled ? "bg-emerald-500" : "bg-zinc-300",
                            ].join(" ")}
                          >
                            <span
                              className={[
                                "inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform",
                                enabled ? "translate-x-5" : "translate-x-0.5",
                              ].join(" ")}
                            />
                            {isPending && (
                              <span className="absolute inset-0 flex items-center justify-center">
                                <span className="h-3 w-3 animate-spin rounded-full border-2 border-white border-t-transparent" />
                              </span>
                            )}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </div>

            <div className="border-t border-zinc-200 px-4 py-3 bg-zinc-50 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:px-6">
              <div className="text-xs text-zinc-500">
                狀態：
                <span
                  className={
                    selected.enabled ? "text-emerald-700" : "text-zinc-500"
                  }
                >
                  {selected.enabled ? "啟用中" : "已停用"}
                </span>
              </div>
              {selected.enabled ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void toggleEnabled(selected, false)}
                  className="inline-flex items-center justify-center gap-2 h-10 w-full px-4 rounded-md border border-zinc-200 bg-white text-sm font-medium text-zinc-900 hover:bg-zinc-100 transition-colors disabled:opacity-60 sm:h-9 sm:w-auto"
                >
                  {pendingAction === "toggle" ? "處理中..." : "停用帳號"}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void toggleEnabled(selected, true)}
                  className="inline-flex items-center justify-center gap-2 h-10 w-full px-4 rounded-md bg-zinc-900 text-white text-sm font-medium hover:bg-zinc-800 transition-colors disabled:opacity-60 sm:h-9 sm:w-auto"
                >
                  {pendingAction === "toggle" ? "處理中..." : "啟用帳號"}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
