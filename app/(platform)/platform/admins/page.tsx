"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import { apiFetch, ApiError } from "@/app/lib/api";
import type {
  AdminScope,
  AdminUser,
  AgentLine,
  CursorList,
} from "@/app/lib/types";

import { usePlatformAuth } from "../../components/AuthContext";

type ScopeFilter = "all" | AdminScope;

export default function AdminsPage() {
  const { token, isAuthed } = usePlatformAuth();

  const [admins, setAdmins] = useState<AdminUser[]>([]);
  const [agentLines, setAgentLines] = useState<AgentLine[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [scopeFilter, setScopeFilter] = useState<ScopeFilter>("all");
  const [agentLineFilter, setAgentLineFilter] = useState<string>("");
  const [query, setQuery] = useState("");

  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<AdminUser | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const agentLineMap = useMemo(() => {
    const m = new Map<string, AgentLine>();
    for (const al of agentLines) m.set(al.id, al);
    return m;
  }, [agentLines]);

  const fetchAdmins = useCallback(async () => {
    // `token` may be null under cookie-session auth; rely on `isAuthed`.
    if (!isAuthed) return;
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (scopeFilter !== "all") params.set("scope", scopeFilter);
      if (agentLineFilter) params.set("agent_line_id", agentLineFilter);
      if (query.trim()) params.set("q", query.trim());
      params.set("limit", "100");
      const res = await apiFetch<CursorList<AdminUser>>(
        `/api/v1/admin/admins?${params.toString()}`,
        { token },
      );
      setAdmins(res.data ?? []);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "載入管理員清單失敗");
    } finally {
      setLoading(false);
    }
  }, [isAuthed, token, scopeFilter, agentLineFilter, query]);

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
        // Non-fatal: keep page usable without agent line dropdown.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isAuthed, token]);

  useEffect(() => {
    if (!isAuthed) return;
    void fetchAdmins();
  }, [isAuthed, fetchAdmins]);

  const handleDelete = async (admin: AdminUser) => {
    if (!isAuthed) return;
    if (!confirm(`確定要刪除管理員 ${admin.username} 嗎？此動作無法復原。`)) return;
    setBusyId(admin.id);
    try {
      await apiFetch(`/api/v1/admin/admins/${admin.id}`, {
        method: "DELETE",
        token,
      });
      await fetchAdmins();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "刪除失敗");
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleEnabled = async (admin: AdminUser) => {
    if (!isAuthed) return;
    setBusyId(admin.id);
    try {
      await apiFetch<AdminUser>(`/api/v1/admin/admins/${admin.id}`, {
        method: "PATCH",
        token,
        body: { enabled: !(admin.enabled ?? true) },
      });
      await fetchAdmins();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "更新失敗");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-zinc-900 sm:text-2xl">
            管理員帳號
          </h1>
          <p className="mt-1 text-xs text-zinc-600 sm:text-sm">
            平台超管 + 各代理線管理員一覽 · 密碼以 bcrypt 加密保存
          </p>
        </div>
        <button
          type="button"
          onClick={() => setCreating(true)}
          className="inline-flex h-10 w-full items-center justify-center rounded-md bg-zinc-900 px-4 text-sm font-medium text-white hover:bg-zinc-800 transition-colors sm:h-9 sm:w-auto"
        >
          新增管理員
        </button>
      </div>

      <div className="grid gap-3 rounded-lg border border-zinc-200 bg-white p-3 sm:grid-cols-2 sm:items-end sm:p-4 lg:grid-cols-[auto_auto_1fr]">
        <div className="flex flex-col gap-1">
          <label className="text-xs font-medium text-zinc-700">Scope</label>
          <select
            value={scopeFilter}
            onChange={(e) => setScopeFilter(e.target.value as ScopeFilter)}
            className="h-10 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent sm:h-9 lg:min-w-[140px]"
          >
            <option value="all">全部</option>
            <option value="platform">平台超管</option>
            <option value="agent_line">代理線管理員</option>
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <label className="text-xs font-medium text-zinc-700">代理線</label>
          <select
            value={agentLineFilter}
            onChange={(e) => setAgentLineFilter(e.target.value)}
            className="h-10 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent sm:h-9 lg:min-w-[220px]"
          >
            <option value="">全部</option>
            {agentLines.map((al) => (
              <option key={al.id} value={al.id}>
                {al.code} · {al.name}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1 sm:col-span-2 lg:col-span-1">
          <label className="text-xs font-medium text-zinc-700">搜尋</label>
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="帳號 / 顯示名稱"
            className="h-10 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent sm:h-9"
          />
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
          <table className="w-full min-w-[880px] text-left text-sm">
            <thead className="bg-zinc-50 border-b border-zinc-200 text-xs font-medium uppercase tracking-wider text-zinc-500">
              <tr>
                <th className="px-4 py-3 font-medium">帳號</th>
                <th className="px-4 py-3 font-medium">顯示名稱</th>
                <th className="px-4 py-3 font-medium">Scope</th>
                <th className="px-4 py-3 font-medium">所屬代理線</th>
                <th className="px-4 py-3 font-medium">狀態</th>
                <th className="px-4 py-3 font-medium">最後登入</th>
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
              ) : admins.length === 0 ? (
                <tr>
                  <td
                    colSpan={7}
                    className="px-4 py-10 text-center text-sm text-zinc-500"
                  >
                    尚無管理員
                  </td>
                </tr>
              ) : (
                admins.map((a) => {
                  const al = a.agent_line_id
                    ? agentLineMap.get(a.agent_line_id)
                    : null;
                  const enabled = a.enabled ?? true;
                  const busy = busyId === a.id;
                  return (
                    <tr
                      key={a.id}
                      className="border-b border-zinc-200 last:border-0 hover:bg-zinc-50 transition-colors"
                    >
                      <td className="px-4 py-3 font-mono text-xs text-zinc-900">
                        {a.username}
                      </td>
                      <td className="px-4 py-3 text-zinc-900">
                        {a.display_name}
                      </td>
                      <td className="px-4 py-3">
                        {a.scope === "platform" ? (
                          <span className="inline-flex items-center h-5 px-2 rounded-md bg-purple-50 text-purple-700 text-xs font-medium">
                            平台超管
                          </span>
                        ) : (
                          <span className="inline-flex items-center h-5 px-2 rounded-md bg-blue-50 text-blue-700 text-xs font-medium">
                            代理線
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs text-zinc-700">
                        {al ? (
                          <>
                            <span className="font-mono">{al.code}</span>
                            <span className="ml-1 text-zinc-500">
                              {al.name}
                            </span>
                          </>
                        ) : a.agent_line_id ? (
                          <span className="font-mono text-zinc-400">
                            {a.agent_line_id.slice(0, 8)}…
                          </span>
                        ) : (
                          <span className="text-zinc-400">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {enabled ? (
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
                        {a.last_login_at
                          ? new Date(a.last_login_at).toLocaleString("zh-TW")
                          : "—"}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => setEditing(a)}
                            disabled={busy}
                            className="inline-flex items-center h-8 px-3 rounded-md text-sm font-medium text-zinc-700 hover:bg-zinc-100 transition-colors disabled:opacity-50"
                          >
                            編輯
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleEnabled(a)}
                            disabled={busy}
                            className={
                              enabled
                                ? "inline-flex items-center h-8 px-3 rounded-md text-sm font-medium text-amber-700 hover:bg-amber-50 transition-colors disabled:opacity-50"
                                : "inline-flex items-center h-8 px-3 rounded-md text-sm font-medium text-emerald-700 hover:bg-emerald-50 transition-colors disabled:opacity-50"
                            }
                          >
                            {busy ? "處理中..." : enabled ? "停用" : "啟用"}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(a)}
                            disabled={busy}
                            className="inline-flex items-center h-8 px-3 rounded-md text-sm font-medium text-red-600 hover:bg-red-50 hover:text-red-700 transition-colors disabled:opacity-50"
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
            <div className="px-4 py-10 text-center text-sm text-zinc-500">
              <span className="inline-flex items-center gap-2">
                <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-zinc-300 border-t-zinc-900" />
                載入中...
              </span>
            </div>
          ) : admins.length === 0 ? (
            <div className="px-4 py-10 text-center text-sm text-zinc-500">
              尚無管理員
            </div>
          ) : (
            admins.map((a) => {
              const al = a.agent_line_id
                ? agentLineMap.get(a.agent_line_id)
                : null;
              const enabled = a.enabled ?? true;
              const busy = busyId === a.id;
              return (
                <div key={a.id} className="p-4 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-zinc-900">
                        {a.display_name}
                      </div>
                      <div className="mt-0.5 font-mono text-xs text-zinc-500">
                        {a.username}
                      </div>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      {a.scope === "platform" ? (
                        <span className="inline-flex items-center h-5 px-2 rounded-md bg-purple-50 text-purple-700 text-xs font-medium">
                          平台超管
                        </span>
                      ) : (
                        <span className="inline-flex items-center h-5 px-2 rounded-md bg-blue-50 text-blue-700 text-xs font-medium">
                          代理線
                        </span>
                      )}
                      {enabled ? (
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
                  </div>

                  <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
                    <dt className="text-zinc-500">所屬代理線</dt>
                    <dd className="text-right text-zinc-700">
                      {al ? (
                        <>
                          <span className="font-mono">{al.code}</span>
                          <span className="ml-1 text-zinc-500">{al.name}</span>
                        </>
                      ) : a.agent_line_id ? (
                        <span className="font-mono text-zinc-400">
                          {a.agent_line_id.slice(0, 8)}…
                        </span>
                      ) : (
                        <span className="text-zinc-400">—</span>
                      )}
                    </dd>
                    <dt className="text-zinc-500">最後登入</dt>
                    <dd className="text-right font-mono text-zinc-700">
                      {a.last_login_at
                        ? new Date(a.last_login_at).toLocaleString("zh-TW")
                        : "—"}
                    </dd>
                  </dl>

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setEditing(a)}
                      disabled={busy}
                      className="inline-flex flex-1 items-center justify-center h-10 min-w-[80px] px-3 rounded-md border border-zinc-200 bg-white text-sm font-medium text-zinc-700 hover:bg-zinc-100 transition-colors disabled:opacity-50"
                    >
                      編輯
                    </button>
                    <button
                      type="button"
                      onClick={() => handleToggleEnabled(a)}
                      disabled={busy}
                      className={
                        enabled
                          ? "inline-flex flex-1 items-center justify-center h-10 min-w-[80px] px-3 rounded-md border border-amber-200 bg-white text-sm font-medium text-amber-700 hover:bg-amber-50 transition-colors disabled:opacity-50"
                          : "inline-flex flex-1 items-center justify-center h-10 min-w-[80px] px-3 rounded-md border border-emerald-200 bg-white text-sm font-medium text-emerald-700 hover:bg-emerald-50 transition-colors disabled:opacity-50"
                      }
                    >
                      {busy ? "處理中..." : enabled ? "停用" : "啟用"}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(a)}
                      disabled={busy}
                      className="inline-flex flex-1 items-center justify-center h-10 min-w-[80px] px-3 rounded-md border border-red-200 bg-white text-sm font-medium text-red-600 hover:bg-red-50 hover:text-red-700 transition-colors disabled:opacity-50"
                    >
                      刪除
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {creating && (
        <CreateAdminModal
          agentLines={agentLines}
          onClose={() => setCreating(false)}
          onSuccess={async () => {
            setCreating(false);
            await fetchAdmins();
          }}
        />
      )}

      {editing && (
        <EditAdminModal
          admin={editing}
          onClose={() => setEditing(null)}
          onSuccess={async () => {
            setEditing(null);
            await fetchAdmins();
          }}
        />
      )}
    </div>
  );
}

// ---------- Create ----------

function CreateAdminModal({
  agentLines,
  onClose,
  onSuccess,
}: {
  agentLines: AgentLine[];
  onClose: () => void;
  onSuccess: () => Promise<void> | void;
}) {
  const { token, isAuthed } = usePlatformAuth();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [scope, setScope] = useState<AdminScope>("agent_line");
  const [agentLineId, setAgentLineId] = useState<string>(
    agentLines[0]?.id ?? "",
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!isAuthed || submitting) return;
    if (!username.trim() || !password || !displayName.trim()) {
      setError("請填寫帳號、密碼與顯示名稱");
      return;
    }
    if (scope === "agent_line" && !agentLineId) {
      setError("請選擇所屬代理線");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await apiFetch<AdminUser>("/api/v1/admin/admins", {
        method: "POST",
        token,
        body: {
          username: username.trim().toLowerCase(),
          password,
          display_name: displayName.trim(),
          scope,
          agent_line_id: scope === "agent_line" ? agentLineId : null,
        },
      });
      await onSuccess();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "新增失敗");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModalShell title="新增管理員" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <Field label="Scope">
          <select
            value={scope}
            onChange={(e) => setScope(e.target.value as AdminScope)}
            className="h-9 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent"
          >
            <option value="agent_line">代理線管理員</option>
            <option value="platform">平台超管</option>
          </select>
        </Field>

        {scope === "agent_line" && (
          <Field label="所屬代理線">
            <select
              value={agentLineId}
              onChange={(e) => setAgentLineId(e.target.value)}
              className="h-9 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent"
            >
              {agentLines.length === 0 && (
                <option value="">尚無代理線</option>
              )}
              {agentLines.map((al) => (
                <option key={al.id} value={al.id}>
                  {al.code} · {al.name}
                </option>
              ))}
            </select>
          </Field>
        )}

        <Field label="帳號">
          <input
            type="text"
            autoComplete="off"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="a001admin"
            className="h-9 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent"
          />
          <p className="mt-1 text-[11px] text-zinc-500">
            3–64 字元，小寫英數或底線，開頭為英數。
          </p>
        </Field>

        <Field label="顯示名稱">
          <input
            type="text"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="A001 Admin"
            className="h-9 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent"
          />
        </Field>

        <Field label="密碼">
          <input
            type="text"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="至少 8 碼"
            className="h-9 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent"
          />
        </Field>

        {error && (
          <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {error}
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-9 items-center rounded-md px-4 text-sm font-medium text-zinc-700 hover:bg-zinc-100 transition-colors"
          >
            取消
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex h-9 items-center rounded-md bg-zinc-900 px-4 text-sm font-medium text-white hover:bg-zinc-800 transition-colors disabled:opacity-50"
          >
            {submitting ? "建立中..." : "建立"}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

// ---------- Edit ----------

function EditAdminModal({
  admin,
  onClose,
  onSuccess,
}: {
  admin: AdminUser;
  onClose: () => void;
  onSuccess: () => Promise<void> | void;
}) {
  const { token, isAuthed } = usePlatformAuth();
  const [displayName, setDisplayName] = useState(admin.display_name);
  const [newPassword, setNewPassword] = useState("");
  const [enabled, setEnabled] = useState(admin.enabled ?? true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!isAuthed || submitting) return;

    const body: Record<string, unknown> = {};
    if (displayName.trim() && displayName !== admin.display_name) {
      body.display_name = displayName.trim();
    }
    if (newPassword) {
      if (newPassword.length < 8) {
        setError("新密碼至少 8 碼");
        return;
      }
      body.password = newPassword;
    }
    if (enabled !== (admin.enabled ?? true)) {
      body.enabled = enabled;
    }

    if (Object.keys(body).length === 0) {
      setError("沒有任何變更");
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      await apiFetch<AdminUser>(`/api/v1/admin/admins/${admin.id}`, {
        method: "PATCH",
        token,
        body,
      });
      await onSuccess();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "更新失敗");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModalShell title={`編輯管理員：${admin.username}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <Field label="帳號（不可變更）">
          <input
            type="text"
            value={admin.username}
            disabled
            className="h-9 w-full rounded-md border border-zinc-200 bg-zinc-50 px-3 text-sm text-zinc-500 font-mono"
          />
        </Field>

        <Field label="顯示名稱">
          <input
            type="text"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            className="h-9 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent"
          />
        </Field>

        <Field label="重設密碼（留空則不變更）">
          <input
            type="text"
            autoComplete="new-password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="留空不變更"
            className="h-9 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent"
          />
        </Field>

        <Field label="狀態">
          <label className="inline-flex items-center gap-2 text-sm text-zinc-900">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              className="h-4 w-4 rounded border-zinc-300"
            />
            啟用
          </label>
        </Field>

        {error && (
          <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {error}
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-9 items-center rounded-md px-4 text-sm font-medium text-zinc-700 hover:bg-zinc-100 transition-colors"
          >
            取消
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex h-9 items-center rounded-md bg-zinc-900 px-4 text-sm font-medium text-white hover:bg-zinc-800 transition-colors disabled:opacity-50"
          >
            {submitting ? "儲存中..." : "儲存"}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

// ---------- Shared tiny components ----------

function ModalShell({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <div role="dialog" aria-modal="true" aria-labelledby="admins-modal-title">
      <div
        className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm animate-fade-in"
        onClick={onClose}
      />
      <div className="fixed left-1/2 top-1/2 z-50 w-[calc(100%-2rem)] max-w-md max-h-[90vh] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-lg border border-zinc-200 bg-white p-5 shadow-lg animate-scale-in sm:p-6">
        <div className="mb-4 flex items-start justify-between">
          <h2
            id="admins-modal-title"
            className="text-base font-semibold text-zinc-900"
          >
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="close"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-zinc-500 hover:bg-zinc-100"
          >
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-xs font-medium text-zinc-700">
        {label}
      </span>
      {children}
    </label>
  );
}
