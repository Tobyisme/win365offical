"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import { apiFetch, ApiError } from "@/app/lib/api";
import type { AdminUser, AgentLine } from "@/app/lib/types";

import { usePlatformAuth } from "../../components/AuthContext";

// ---- Local DTO types (mirrors admin/audit.go auditActionView) ---------------

type AuditActionView = {
  id: number;
  created_at: string;
  admin_id: string;
  admin_username: string;
  admin_display_name: string;
  actor_scope: "platform" | "agent_line" | string;
  agent_line_id: string | null;
  agent_line_code: string | null;
  agent_line_name: string | null;
  action: string;
  resource_type: string;
  resource_id: string | null;
  before: unknown;
  after: unknown;
  ip: string | null;
  user_agent: string | null;
  request_id: string | null;
};

type AuditActionListResponse = {
  data: AuditActionView[];
  total: number;
};

// ---- Static filter options --------------------------------------------------
//
// The backend stores `action` as free-form text ("<resource>.<verb>") so we
// also allow a free-text fallback. This dropdown just exposes the common ones
// for a fast click.

const COMMON_ACTIONS: { label: string; value: string }[] = [
  { label: "全部", value: "" },
  { label: "用戶 — 更新", value: "user.update" },
  { label: "用戶 — 停用", value: "user.disable" },
  { label: "用戶 — 刪除", value: "user.delete" },
  { label: "代理線 — 新增", value: "agent_line.create" },
  { label: "代理線 — 更新", value: "agent_line.update" },
  { label: "代理線 — 停用", value: "agent_line.disable" },
  { label: "代理線 — 刪除", value: "agent_line.delete" },
  { label: "代理線 — 清除", value: "agent_line.purge" },
  { label: "服務 — 新增", value: "service.create" },
  { label: "服務 — 更新", value: "service.update" },
  { label: "服務 — 停用", value: "service.disable" },
  { label: "服務 — 刪除", value: "service.delete" },
  { label: "服務 — 重發 SSO Secret", value: "service.regenerate_sso_secret" },
  { label: "代理線授權 — 新增", value: "agent_line_service.grant" },
  { label: "代理線授權 — 更新", value: "agent_line_service.update" },
  { label: "代理線授權 — 移除", value: "agent_line_service.remove" },
  { label: "用戶授權 — 新增", value: "user_service.grant" },
  { label: "用戶授權 — 移除", value: "user_service.remove" },
  { label: "管理員 — 新增", value: "admin.create" },
  { label: "管理員 — 更新", value: "admin.update" },
  { label: "管理員 — 刪除", value: "admin.delete" },
  { label: "管理員 — 登入", value: "admin.login" },
];

const PAGE_LIMIT = 50;

// ---- Helpers ----------------------------------------------------------------

function formatDateTime(iso: string | null | undefined): string {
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

// dateInputToRFC3339 converts an "YYYY-MM-DD" string from <input type="date">
// to an RFC3339 timestamp pinned at UTC midnight. The backend accepts either
// but we normalise up-front to keep the URL reproducible.
function dateInputToISO(v: string, endOfDay = false): string {
  if (!v) return "";
  const iso = endOfDay ? `${v}T23:59:59.999Z` : `${v}T00:00:00Z`;
  return iso;
}

// ---- Page -------------------------------------------------------------------

export default function PlatformAuditActionsPage() {
  const { token, isAuthed } = usePlatformAuth();

  const [rows, setRows] = useState<AuditActionView[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0); // zero-based page index
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [agentLines, setAgentLines] = useState<AgentLine[]>([]);
  const [admins, setAdmins] = useState<AdminUser[]>([]);

  // Filter state
  const [adminId, setAdminId] = useState<string>("");
  const [agentLineId, setAgentLineId] = useState<string>("");
  const [actionFilter, setActionFilter] = useState<string>("");
  const [actionCustom, setActionCustom] = useState<string>("");
  const [fromDate, setFromDate] = useState<string>("");
  const [toDate, setToDate] = useState<string>("");

  const [detail, setDetail] = useState<AuditActionView | null>(null);

  const agentLineMap = useMemo(() => {
    const m = new Map<string, AgentLine>();
    for (const al of agentLines) m.set(al.id, al);
    return m;
  }, [agentLines]);

  const effectiveAction = actionFilter || actionCustom.trim();

  const buildParams = useCallback(
    (pageIdx: number): URLSearchParams => {
      const p = new URLSearchParams();
      p.set("limit", String(PAGE_LIMIT));
      p.set("offset", String(pageIdx * PAGE_LIMIT));
      if (adminId) p.set("admin_id", adminId);
      if (agentLineId) p.set("agent_line_id", agentLineId);
      if (effectiveAction) p.set("action", effectiveAction);
      if (fromDate) p.set("since", dateInputToISO(fromDate, false));
      if (toDate) p.set("until", dateInputToISO(toDate, true));
      return p;
    },
    [adminId, agentLineId, effectiveAction, fromDate, toDate],
  );

  const fetchPage = useCallback(
    async (pageIdx: number) => {
      // `token` may be null under cookie-session auth; rely on `isAuthed`.
      if (!isAuthed) return;
      setLoading(true);
      setError(null);
      try {
        const res = await apiFetch<AuditActionListResponse>(
          `/api/v1/admin/audit/actions?${buildParams(pageIdx).toString()}`,
          { token },
        );
        setRows(res.data ?? []);
        setTotal(res.total ?? 0);
        setPage(pageIdx);
      } catch (err) {
        setError(describeApiError(err, "載入操作稽核失敗"));
        setRows([]);
        setTotal(0);
      } finally {
        setLoading(false);
      }
    },
    [isAuthed, token, buildParams],
  );

  // Bootstrap the filter dropdowns.
  useEffect(() => {
    if (!isAuthed) return;
    let cancelled = false;
    (async () => {
      try {
        const [alRes, adRes] = await Promise.all([
          apiFetch<{ data: AgentLine[] }>(
            "/api/v1/admin/agent-lines?limit=200",
            { token },
          ),
          apiFetch<{ data: AdminUser[] }>(
            "/api/v1/admin/admins?limit=200",
            { token },
          ),
        ]);
        if (cancelled) return;
        setAgentLines(alRes.data ?? []);
        setAdmins(adRes.data ?? []);
      } catch {
        // Non-fatal — the filter dropdowns degrade to empty but the list
        // still works if the user doesn't need them.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isAuthed, token]);

  useEffect(() => {
    if (!isAuthed) return;
    void fetchPage(0);
  }, [isAuthed, fetchPage]);

  const resetFilters = () => {
    setAdminId("");
    setAgentLineId("");
    setActionFilter("");
    setActionCustom("");
    setFromDate("");
    setToDate("");
  };

  const totalPages = Math.max(1, Math.ceil(total / PAGE_LIMIT));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-900">
          操作稽核
        </h1>
        <p className="mt-1 text-sm text-zinc-600">
          管理員敏感動作紀錄 · 僅超管可檢視
        </p>
      </div>

      <div className="flex flex-wrap items-end gap-3 rounded-lg border border-zinc-200 bg-white px-4 py-3">
        <FilterField label="管理員">
          <select
            value={adminId}
            onChange={(e) => setAdminId(e.target.value)}
            className="h-9 min-w-[200px] rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent"
          >
            <option value="">全部</option>
            {admins.map((a) => (
              <option key={a.id} value={a.id}>
                {a.display_name}（{a.username}）
              </option>
            ))}
          </select>
        </FilterField>

        <FilterField label="代理線">
          <select
            value={agentLineId}
            onChange={(e) => setAgentLineId(e.target.value)}
            className="h-9 min-w-[200px] rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent"
          >
            <option value="">全部</option>
            {agentLines.map((al) => (
              <option key={al.id} value={al.id}>
                {al.code} · {al.name}
              </option>
            ))}
          </select>
        </FilterField>

        <FilterField label="動作（常用）">
          <select
            value={actionFilter}
            onChange={(e) => {
              setActionFilter(e.target.value);
              if (e.target.value) setActionCustom("");
            }}
            className="h-9 min-w-[200px] rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent"
          >
            {COMMON_ACTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </FilterField>

        <FilterField label="動作（自訂關鍵字）">
          <input
            type="text"
            value={actionCustom}
            onChange={(e) => {
              setActionCustom(e.target.value);
              if (e.target.value) setActionFilter("");
            }}
            placeholder="e.g. service."
            className="h-9 w-52 rounded-md border border-zinc-300 bg-white px-3 font-mono text-xs text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent"
          />
        </FilterField>

        <FilterField label="起始日">
          <input
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            className="h-9 rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent"
          />
        </FilterField>

        <FilterField label="結束日">
          <input
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            className="h-9 rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent"
          />
        </FilterField>

        <div className="flex gap-2">
          <button
            type="button"
            disabled={loading}
            onClick={() => void fetchPage(0)}
            className="inline-flex h-9 items-center justify-center rounded-md bg-zinc-900 px-4 text-sm font-medium text-white hover:bg-zinc-800 transition-colors disabled:opacity-60"
          >
            {loading ? "處理中..." : "套用篩選"}
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={resetFilters}
            className="inline-flex h-9 items-center justify-center rounded-md border border-zinc-200 bg-white px-4 text-sm font-medium text-zinc-700 hover:bg-zinc-100 transition-colors disabled:opacity-60"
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
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1080px] text-left text-sm">
            <thead className="bg-zinc-50 border-b border-zinc-200 text-xs font-medium uppercase tracking-wider text-zinc-500">
              <tr>
                <th className="px-4 py-3 font-medium">時間</th>
                <th className="px-4 py-3 font-medium">管理員</th>
                <th className="px-4 py-3 font-medium">動作</th>
                <th className="px-4 py-3 font-medium">資源</th>
                <th className="px-4 py-3 font-medium">IP</th>
                <th className="px-4 py-3 text-right font-medium">操作</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td
                    colSpan={6}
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
                    colSpan={6}
                    className="px-4 py-10 text-center text-sm text-zinc-500"
                  >
                    沒有符合條件的紀錄
                  </td>
                </tr>
              ) : (
                rows.map((row) => {
                  const al = row.agent_line_id
                    ? agentLineMap.get(row.agent_line_id)
                    : null;
                  return (
                    <tr
                      key={row.id}
                      className="border-b border-zinc-200 last:border-0 hover:bg-zinc-50 transition-colors"
                    >
                      <td className="px-4 py-3 font-mono text-xs text-zinc-700 whitespace-nowrap">
                        {formatDateTime(row.created_at)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-col">
                          <span className="text-zinc-900">
                            {row.admin_display_name || "—"}
                          </span>
                          <span className="flex items-center gap-2 font-mono text-[11px] text-zinc-500">
                            <span>{row.admin_username}</span>
                            <ScopeBadge scope={row.actor_scope} />
                            {row.agent_line_id ? (
                              <span className="text-zinc-500">
                                · {row.agent_line_code || al?.code || "—"}
                              </span>
                            ) : null}
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <span className="inline-flex items-center rounded-md bg-zinc-100 px-2 py-0.5 font-mono text-[11px] text-zinc-800">
                          {row.action}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-xs">
                        <div className="text-zinc-900">{row.resource_type}</div>
                        {row.resource_id ? (
                          <div className="font-mono text-[11px] text-zinc-500">
                            {row.resource_id}
                          </div>
                        ) : null}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-zinc-600">
                        {row.ip ?? "—"}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => setDetail(row)}
                          className="inline-flex items-center h-8 px-3 rounded-md text-sm font-medium text-zinc-700 hover:bg-zinc-100 transition-colors"
                        >
                          詳情
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="flex items-center justify-between border-t border-zinc-200 px-5 py-3 text-xs text-zinc-500">
          <span>
            共 {total} 筆 · 第 {page + 1} / {totalPages} 頁
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={loading || page === 0}
              onClick={() => void fetchPage(page - 1)}
              className="inline-flex items-center justify-center h-8 px-3 rounded-md border border-zinc-200 bg-white text-xs font-medium text-zinc-700 hover:bg-zinc-100 transition-colors disabled:opacity-40"
            >
              上一頁
            </button>
            <button
              type="button"
              disabled={loading || page + 1 >= totalPages}
              onClick={() => void fetchPage(page + 1)}
              className="inline-flex items-center justify-center h-8 px-3 rounded-md border border-zinc-200 bg-white text-xs font-medium text-zinc-700 hover:bg-zinc-100 transition-colors disabled:opacity-40"
            >
              下一頁
            </button>
          </div>
        </div>
      </div>

      {detail && <DetailModal entry={detail} onClose={() => setDetail(null)} />}
    </div>
  );
}

// ---- Sub-components ---------------------------------------------------------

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

function ScopeBadge({ scope }: { scope: string }) {
  const label =
    scope === "platform" ? "超管" : scope === "agent_line" ? "代理管" : scope;
  const cls =
    scope === "platform"
      ? "bg-violet-50 text-violet-700"
      : scope === "agent_line"
      ? "bg-sky-50 text-sky-700"
      : "bg-zinc-100 text-zinc-600";
  return (
    <span
      className={`inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-medium ${cls}`}
    >
      {label}
    </span>
  );
}

function DetailModal({
  entry,
  onClose,
}: {
  entry: AuditActionView;
  onClose: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 px-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl max-h-[90vh] overflow-y-auto rounded-lg bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between border-b border-zinc-200 px-6 py-4">
          <div>
            <div className="text-sm font-mono text-zinc-500">#{entry.id}</div>
            <div className="mt-0.5 text-lg font-semibold text-zinc-900">
              {entry.action}
            </div>
            <div className="mt-0.5 text-xs text-zinc-600">
              {formatDateTime(entry.created_at)} ·{" "}
              {entry.admin_display_name || entry.admin_username}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-8 items-center rounded-md px-3 text-sm text-zinc-700 hover:bg-zinc-100"
          >
            關閉
          </button>
        </div>

        <div className="space-y-5 px-6 py-5 text-sm">
          <DetailRow label="資源類型" value={entry.resource_type} />
          <DetailRow label="資源 ID" value={entry.resource_id ?? "—"} mono />
          <DetailRow label="IP" value={entry.ip ?? "—"} mono />
          <DetailRow label="User-Agent" value={entry.user_agent ?? "—"} mono />
          <DetailRow label="Request ID" value={entry.request_id ?? "—"} mono />

          <JSONBlock label="Before" value={entry.before} />
          <JSONBlock label="After" value={entry.after} />
        </div>
      </div>
    </div>
  );
}

function DetailRow({
  label,
  value,
  mono,
}: {
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <div className="grid grid-cols-[120px_1fr] gap-3">
      <div className="text-xs font-medium text-zinc-500 pt-0.5">{label}</div>
      <div className={mono ? "font-mono text-xs text-zinc-800" : "text-zinc-900"}>
        {value}
      </div>
    </div>
  );
}

function JSONBlock({ label, value }: { label: string; value: unknown }) {
  const pretty = useMemo(() => {
    if (value === null || value === undefined) return "null";
    try {
      return JSON.stringify(value, null, 2);
    } catch {
      return String(value);
    }
  }, [value]);
  return (
    <div>
      <div className="mb-1 text-xs font-medium text-zinc-500">{label}</div>
      <pre className="max-h-[320px] overflow-auto rounded-md border border-zinc-200 bg-zinc-50 p-3 font-mono text-[11px] leading-relaxed text-zinc-800 whitespace-pre-wrap break-all">
        {pretty}
      </pre>
    </div>
  );
}
