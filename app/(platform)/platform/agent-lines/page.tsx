"use client";

import { useCallback, useEffect, useState } from "react";
import { apiFetch, ApiError } from "@/app/lib/api";
import type { AgentLine, CursorList } from "@/app/lib/types";
import { usePlatformAuth } from "../../components/AuthContext";

// Agent-line management — live table with search, create, edit, disable, delete.

export default function AgentLinesPage() {
  const { token, isAuthed } = usePlatformAuth();
  const [lines, setLines] = useState<AgentLine[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [query, setQuery] = useState("");
  const [enabledFilter, setEnabledFilter] = useState<"all" | "true" | "false">("all");

  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<AgentLine | null>(null);
  const [purging, setPurging] = useState<AgentLine | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const fetchLines = useCallback(async () => {
    // `token` may be null under cookie-session auth; rely on `isAuthed`.
    if (!isAuthed) return;
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (query.trim()) params.set("q", query.trim());
      if (enabledFilter !== "all") params.set("enabled", enabledFilter);
      params.set("limit", "100");
      const res = await apiFetch<CursorList<AgentLine>>(
        `/api/v1/admin/agent-lines?${params.toString()}`,
        { token },
      );
      setLines(res.data ?? []);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message || `載入失敗 (${err.code})`);
      } else {
        setError("載入代理線清單失敗");
      }
    } finally {
      setLoading(false);
    }
  }, [isAuthed, token, query, enabledFilter]);

  useEffect(() => {
    if (!isAuthed) return;
    void fetchLines();
  }, [isAuthed, fetchLines]);

  const handleDisable = async (line: AgentLine) => {
    if (!isAuthed) return;
    if (!confirm(`確定要停用代理線 ${line.code} 嗎？`)) return;
    setBusyId(line.id);
    try {
      await apiFetch<AgentLine>(`/api/v1/admin/agent-lines/${line.id}/disable`, {
        method: "POST",
        token,
      });
      await fetchLines();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "停用失敗");
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (line: AgentLine) => {
    if (!isAuthed) return;
    if (!confirm(`確定要刪除代理線 ${line.code}？此動作無法復原。`)) return;
    setBusyId(line.id);
    try {
      await apiFetch(`/api/v1/admin/agent-lines/${line.id}`, {
        method: "DELETE",
        token,
      });
      await fetchLines();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "刪除失敗");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-zinc-900 sm:text-2xl">代理線管理</h1>
          <p className="mt-1 text-xs text-zinc-600 sm:text-sm">每條代理線以 code 作為唯一識別</p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <input
            type="search"
            placeholder="搜尋 code / 名稱 / 聯絡人"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="h-10 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent sm:h-9 sm:w-64"
          />
          <select
            value={enabledFilter}
            onChange={(e) => setEnabledFilter(e.target.value as "all" | "true" | "false")}
            className="h-10 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent sm:h-9 sm:w-auto"
          >
            <option value="all">全部狀態</option>
            <option value="true">啟用中</option>
            <option value="false">已停用</option>
          </select>
          <button
            type="button"
            onClick={() => setCreating(true)}
            className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-md bg-zinc-900 px-4 text-sm font-medium text-white hover:bg-zinc-800 transition-colors sm:h-9 sm:w-auto"
          >
            + 新增代理線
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
          <table className="w-full min-w-[900px] text-left text-sm">
            <thead className="bg-zinc-50 border-b border-zinc-200 text-xs font-medium uppercase tracking-wider text-zinc-500">
              <tr>
                <th className="px-4 py-3 font-medium">代碼</th>
                <th className="px-4 py-3 font-medium">名稱</th>
                <th className="px-4 py-3 font-medium">聯絡人</th>
                <th className="px-4 py-3 font-medium">狀態</th>
                <th className="px-4 py-3 font-medium">建立時間</th>
                <th className="px-4 py-3 font-medium">更新時間</th>
                <th className="px-4 py-3 text-right font-medium">操作</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-sm text-zinc-500">
                    <span className="inline-flex items-center gap-2">
                      <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-zinc-300 border-t-zinc-900" />
                      載入中...
                    </span>
                  </td>
                </tr>
              ) : lines.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-sm text-zinc-500">
                    沒有符合條件的代理線
                  </td>
                </tr>
              ) : (
                lines.map((line) => (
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
                    <td className="px-4 py-3 font-mono text-xs text-zinc-500">
                      {new Date(line.updated_at).toLocaleString("zh-TW")}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="flex justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => setEditing(line)}
                          disabled={busyId === line.id}
                          className="inline-flex items-center h-8 px-3 rounded-md text-sm font-medium text-zinc-700 hover:bg-zinc-100 transition-colors disabled:opacity-50"
                        >
                          編輯
                        </button>
                        {line.enabled && (
                          <button
                            type="button"
                            onClick={() => handleDisable(line)}
                            disabled={busyId === line.id}
                            className="inline-flex items-center h-8 px-3 rounded-md text-sm font-medium text-amber-700 hover:bg-amber-50 transition-colors disabled:opacity-50"
                          >
                            {busyId === line.id ? "處理中..." : "停用"}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleDelete(line)}
                          disabled={busyId === line.id}
                          className="inline-flex items-center h-8 px-3 rounded-md text-sm font-medium text-red-600 hover:bg-red-50 hover:text-red-700 transition-colors disabled:opacity-50"
                        >
                          {busyId === line.id ? "處理中..." : "刪除"}
                        </button>
                        <button
                          type="button"
                          onClick={() => setPurging(line)}
                          disabled={busyId === line.id}
                          className="inline-flex items-center h-8 px-3 rounded-md text-sm font-medium bg-red-600 text-white hover:bg-red-700 transition-colors disabled:opacity-50"
                        >
                          完全刪除
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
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
          ) : lines.length === 0 ? (
            <div className="px-4 py-10 text-center text-sm text-zinc-500">
              沒有符合條件的代理線
            </div>
          ) : (
            lines.map((line) => {
              const busy = busyId === line.id;
              return (
                <div key={line.id} className="p-4 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="font-mono text-sm font-medium text-zinc-900">
                        {line.code}
                      </div>
                      <div className="mt-0.5 text-sm text-zinc-900">
                        {line.name}
                      </div>
                      {line.contact && (
                        <div className="mt-0.5 text-xs text-zinc-600">
                          {line.contact}
                        </div>
                      )}
                    </div>
                    <StatusBadge enabled={line.enabled} />
                  </div>

                  <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[11px]">
                    <dt className="text-zinc-500">建立</dt>
                    <dd className="text-right font-mono text-zinc-700">
                      {new Date(line.created_at).toLocaleString("zh-TW")}
                    </dd>
                    <dt className="text-zinc-500">更新</dt>
                    <dd className="text-right font-mono text-zinc-700">
                      {new Date(line.updated_at).toLocaleString("zh-TW")}
                    </dd>
                  </dl>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setEditing(line)}
                      disabled={busy}
                      className="inline-flex items-center justify-center h-10 rounded-md border border-zinc-200 bg-white text-sm font-medium text-zinc-700 hover:bg-zinc-100 transition-colors disabled:opacity-50"
                    >
                      編輯
                    </button>
                    {line.enabled && (
                      <button
                        type="button"
                        onClick={() => handleDisable(line)}
                        disabled={busy}
                        className="inline-flex items-center justify-center h-10 rounded-md border border-amber-200 bg-white text-sm font-medium text-amber-700 hover:bg-amber-50 transition-colors disabled:opacity-50"
                      >
                        {busy ? "處理中..." : "停用"}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleDelete(line)}
                      disabled={busy}
                      className="inline-flex items-center justify-center h-10 rounded-md border border-red-200 bg-white text-sm font-medium text-red-600 hover:bg-red-50 transition-colors disabled:opacity-50"
                    >
                      {busy ? "處理中..." : "刪除"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setPurging(line)}
                      disabled={busy}
                      className="inline-flex items-center justify-center h-10 rounded-md bg-red-600 text-sm font-medium text-white hover:bg-red-700 transition-colors disabled:opacity-50"
                    >
                      完全刪除
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {creating && (
        <CreateAgentLineModal
          onClose={() => setCreating(false)}
          onCreated={() => {
            setCreating(false);
            void fetchLines();
          }}
        />
      )}

      {editing && (
        <EditAgentLineModal
          line={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void fetchLines();
          }}
        />
      )}

      {purging && (
        <PurgeAgentLineModal
          line={purging}
          onClose={() => setPurging(null)}
          onPurged={() => {
            setPurging(null);
            void fetchLines();
          }}
        />
      )}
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

function CreateAgentLineModal({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: () => void;
}) {
  const { token, isAuthed } = usePlatformAuth();
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [contact, setContact] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!isAuthed) return;
    const trimmedCode = code.trim();
    const trimmedName = name.trim();
    if (!trimmedCode || !trimmedName) {
      setError("代碼與名稱皆為必填");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await apiFetch<AgentLine>("/api/v1/admin/agent-lines", {
        method: "POST",
        token,
        body: {
          code: trimmedCode,
          name: trimmedName,
          contact: contact.trim() || undefined,
          enabled,
        },
      });
      onCreated();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "建立失敗");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div role="dialog" aria-modal="true">
      <div
        className="fixed inset-0 z-40 bg-black/40 backdrop-blur-sm animate-fade-in"
        onClick={onClose}
      />
      <div className="fixed left-1/2 top-1/2 z-50 w-[calc(100%-2rem)] max-w-md max-h-[90vh] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-lg border border-zinc-200 bg-white shadow-lg animate-scale-in">
        <div className="flex items-start justify-between border-b border-zinc-200 px-6 py-4">
          <div>
            <h3 className="text-base font-semibold text-zinc-900">新增代理線</h3>
            <p className="mt-0.5 text-xs text-zinc-500">建立後 code 無法修改</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-lg text-zinc-400 hover:text-zinc-700 transition-colors"
            aria-label="關閉"
          >
            ×
          </button>
        </div>

        <form className="space-y-4 p-6" onSubmit={submit}>
          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-zinc-700">代碼 *</span>
            <input
              required
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="A001"
              className="h-9 w-full rounded-md border border-zinc-300 bg-white px-3 font-mono text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent"
            />
          </label>

          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-zinc-700">名稱 *</span>
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="h-9 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent"
            />
          </label>

          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-zinc-700">聯絡人</span>
            <input
              value={contact}
              onChange={(e) => setContact(e.target.value)}
              className="h-9 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent"
            />
          </label>

          <label className="flex items-center justify-between rounded-md border border-zinc-200 bg-white px-3 py-2.5">
            <span className="text-sm font-medium text-zinc-900">建立時啟用</span>
            <button
              type="button"
              onClick={() => setEnabled((v) => !v)}
              className={
                enabled
                  ? "relative h-5 w-9 rounded-full bg-zinc-900 transition-colors"
                  : "relative h-5 w-9 rounded-full bg-zinc-200 transition-colors"
              }
              aria-pressed={enabled}
            >
              <span
                className={
                  enabled
                    ? "absolute left-[18px] top-0.5 h-4 w-4 rounded-full bg-white transition-all"
                    : "absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white transition-all"
                }
              />
            </button>
          </label>

          {error && (
            <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {error}
            </div>
          )}

          <div className="flex justify-end gap-2 border-t border-zinc-200 -mx-6 px-6 pt-4 mt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="inline-flex items-center justify-center gap-2 h-9 px-4 rounded-md border border-zinc-200 bg-white text-zinc-900 text-sm font-medium hover:bg-zinc-100 transition-colors disabled:opacity-50"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center justify-center gap-2 h-9 px-4 rounded-md bg-zinc-900 text-white text-sm font-medium hover:bg-zinc-800 transition-colors disabled:opacity-50"
            >
              {submitting ? "處理中..." : "建立"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function EditAgentLineModal({
  line,
  onClose,
  onSaved,
}: {
  line: AgentLine;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { token, isAuthed } = usePlatformAuth();
  const [name, setName] = useState(line.name);
  const [contact, setContact] = useState(line.contact ?? "");
  const [enabled, setEnabled] = useState(line.enabled);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!isAuthed) return;
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError("名稱為必填");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await apiFetch<AgentLine>(`/api/v1/admin/agent-lines/${line.id}`, {
        method: "PATCH",
        token,
        body: {
          name: trimmedName,
          contact: contact.trim() || null,
          enabled,
        },
      });
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "儲存失敗");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div role="dialog" aria-modal="true">
      <div
        className="fixed inset-0 z-40 bg-black/40 backdrop-blur-sm animate-fade-in"
        onClick={onClose}
      />
      <div className="fixed left-1/2 top-1/2 z-50 w-[calc(100%-2rem)] max-w-md max-h-[90vh] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-lg border border-zinc-200 bg-white shadow-lg animate-scale-in">
        <div className="flex items-start justify-between border-b border-zinc-200 px-6 py-4">
          <div>
            <h3 className="text-base font-semibold text-zinc-900">編輯代理線</h3>
            <p className="mt-0.5 text-xs text-zinc-500">代碼無法修改</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-lg text-zinc-400 hover:text-zinc-700 transition-colors"
            aria-label="關閉"
          >
            ×
          </button>
        </div>

        <form className="space-y-4 p-6" onSubmit={submit}>
          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-zinc-700">代碼</span>
            <input
              disabled
              value={line.code}
              className="h-9 w-full rounded-md border border-zinc-200 bg-zinc-50 px-3 font-mono text-sm text-zinc-500"
            />
          </label>

          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-zinc-700">名稱 *</span>
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="h-9 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent"
            />
          </label>

          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-zinc-700">聯絡人</span>
            <input
              value={contact}
              onChange={(e) => setContact(e.target.value)}
              className="h-9 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent"
            />
          </label>

          <label className="flex items-center justify-between rounded-md border border-zinc-200 bg-white px-3 py-2.5">
            <span className="text-sm font-medium text-zinc-900">啟用狀態</span>
            <button
              type="button"
              onClick={() => setEnabled((v) => !v)}
              className={
                enabled
                  ? "relative h-5 w-9 rounded-full bg-zinc-900 transition-colors"
                  : "relative h-5 w-9 rounded-full bg-zinc-200 transition-colors"
              }
              aria-pressed={enabled}
            >
              <span
                className={
                  enabled
                    ? "absolute left-[18px] top-0.5 h-4 w-4 rounded-full bg-white transition-all"
                    : "absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white transition-all"
                }
              />
            </button>
          </label>

          {error && (
            <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {error}
            </div>
          )}

          <div className="flex justify-end gap-2 border-t border-zinc-200 -mx-6 px-6 pt-4 mt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="inline-flex items-center justify-center gap-2 h-9 px-4 rounded-md border border-zinc-200 bg-white text-zinc-900 text-sm font-medium hover:bg-zinc-100 transition-colors disabled:opacity-50"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center justify-center gap-2 h-9 px-4 rounded-md bg-zinc-900 text-white text-sm font-medium hover:bg-zinc-800 transition-colors disabled:opacity-50"
            >
              {submitting ? "處理中..." : "儲存"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function PurgeAgentLineModal({
  line,
  onClose,
  onPurged,
}: {
  line: AgentLine;
  onClose: () => void;
  onPurged: () => void;
}) {
  const { token, isAuthed } = usePlatformAuth();
  const [confirmCode, setConfirmCode] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canConfirm = confirmCode.trim() === line.code;

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!isAuthed || !canConfirm || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await apiFetch(`/api/v1/admin/agent-lines/${line.id}/purge`, {
        method: "POST",
        token,
        body: { confirm_code: confirmCode.trim() },
      });
      onPurged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "完全刪除失敗");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div role="dialog" aria-modal="true">
      <div
        className="fixed inset-0 z-40 bg-black/40 backdrop-blur-sm animate-fade-in"
        onClick={submitting ? undefined : onClose}
      />
      <div className="fixed left-1/2 top-1/2 z-50 w-[calc(100%-2rem)] max-w-md max-h-[90vh] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-lg border border-zinc-200 bg-white shadow-lg animate-scale-in">
        <div className="flex items-start justify-between border-b border-zinc-200 px-6 py-4">
          <div>
            <h3 className="text-base font-semibold text-red-700">完全刪除代理線</h3>
            <p className="mt-0.5 text-xs text-zinc-500">此動作無法復原</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="text-lg text-zinc-400 hover:text-zinc-700 transition-colors disabled:opacity-50"
            aria-label="關閉"
          >
            ×
          </button>
        </div>

        <form className="space-y-4 p-6" onSubmit={submit}>
          <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            此操作將永久刪除「{line.name}」(
            <span className="font-mono font-semibold">{line.code}</span>
            ) 及其<strong className="font-semibold">所有用戶、授權、稽核紀錄、管理員帳號</strong>，無法復原。
          </div>

          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-zinc-700">
              請輸入代理線代碼 <span className="font-mono text-red-700">{line.code}</span> 以確認
            </span>
            <input
              autoFocus
              value={confirmCode}
              onChange={(e) => setConfirmCode(e.target.value)}
              placeholder={line.code}
              className="h-9 w-full rounded-md border border-zinc-300 bg-white px-3 font-mono text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-red-600 focus:border-transparent"
            />
          </label>

          {error && (
            <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {error}
            </div>
          )}

          <div className="flex justify-end gap-2 border-t border-zinc-200 -mx-6 px-6 pt-4 mt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="inline-flex items-center justify-center gap-2 h-9 px-4 rounded-md border border-zinc-200 bg-white text-zinc-900 text-sm font-medium hover:bg-zinc-100 transition-colors disabled:opacity-50"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={!canConfirm || submitting}
              className="inline-flex items-center justify-center gap-2 h-9 px-4 rounded-md bg-red-600 text-white text-sm font-medium hover:bg-red-700 transition-colors disabled:opacity-50 disabled:hover:bg-red-600"
            >
              {submitting ? "處理中..." : "我確認，完全刪除"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
