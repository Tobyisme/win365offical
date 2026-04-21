"use client";

// Ported from sportbot frontend's CodesTab.tsx; rewired to win369's admin
// proxy (/api/agent/services/sportbot/api/admin/codes) via apiFetch. Upstream
// scheme prefix on path is added; auth cookies + X-Internal-Token header
// injection are handled by the Go backend. Visuals swapped from sportbot's
// dark slate palette to win369's light zinc palette; lucide-react icons
// replaced with inline SVGs since win369 does not depend on lucide-react.

import { useEffect, useMemo, useState } from "react";
import { apiFetch, ApiError } from "@/app/lib/api";
import { useServicePrefix } from "@/app/lib/service-prefix";

// --- Types (inlined from upstream lib/api.ts) ---
interface AuthCode {
  id: number;
  code: string;
  platform: string;
  member_account: string;
  duration_days: number;
  max_uses: number;
  used_count: number;
  is_active: boolean;
  note: string;
  agent_id: number | null;
  created_at: string;
}

interface Agent {
  id: number;
  agent_code: string;
  name: string;
  welcome_message: string;
  platform_inquiry_reply: string;
  is_active: boolean;
  created_at: string;
  codes_count: number;
  subscriptions_count: number;
}

interface CreateCodePayload {
  custom_code?: string;
  duration_days: number;
  max_uses: number;
  platform: string;
  member_account: string;
  note?: string;
  agent_id?: number;
}

// Upstream sportbot FastAPI admin subtree — the per-tab proxy base is built
// from the dispatcher-provided prefix (agent or platform) plus /api/admin.

const PLATFORM_OPTIONS = ["博粹", "AT", "T8"] as const;

const DEFAULT_FORM: CreateCodePayload = {
  custom_code: "",
  duration_days: 30,
  max_uses: 1,
  platform: "博粹",
  member_account: "",
  note: "",
};

const STATUS_FILTERS = [
  { id: "all", label: "全部" },
  { id: "active", label: "啟用中" },
  { id: "inactive", label: "已停用" },
] as const;

type StatusFilter = (typeof STATUS_FILTERS)[number]["id"];

// --- Inline icons (lucide-react is not installed in win369) ---
function IconRefresh({ className = "" }: { className?: string }) {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M3 12a9 9 0 0 1 15.5-6.36L21 8" />
      <path d="M21 3v5h-5" />
      <path d="M21 12a9 9 0 0 1-15.5 6.36L3 16" />
      <path d="M3 21v-5h5" />
    </svg>
  );
}
function IconPlus() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}
function IconX({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  );
}
function IconCheck({ size = 11, className = "" }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}
function IconCopy({ size = 11 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  );
}
function IconChevronDown({ size = 15, className = "" }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}
function IconChevronUp({ size = 15, className = "" }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="m18 15-6-6-6 6" />
    </svg>
  );
}
function IconToggleOn() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2" y="6" width="20" height="12" rx="6" />
      <circle cx="16" cy="12" r="2.5" fill="currentColor" />
    </svg>
  );
}
function IconToggleOff() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2" y="6" width="20" height="12" rx="6" />
      <circle cx="8" cy="12" r="2.5" fill="currentColor" />
    </svg>
  );
}
function IconTrash() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
    </svg>
  );
}
function IconSearch({ size = 14, className = "" }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <circle cx="11" cy="11" r="8" />
      <path d="m21 21-4.3-4.3" />
    </svg>
  );
}
function IconFilter({ size = 14, className = "" }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M22 3H2l8 9.46V19l4 2v-8.54L22 3z" />
    </svg>
  );
}

// --- Inline Badge / styled input helpers ---
type BadgeVariant = "green" | "red" | "yellow" | "blue" | "slate";
function Badge({ variant, children }: { variant: BadgeVariant; children: React.ReactNode }) {
  const map: Record<BadgeVariant, string> = {
    green: "border border-emerald-200 bg-emerald-50 text-emerald-700",
    red: "border border-rose-200 bg-rose-50 text-rose-700",
    yellow: "border border-amber-200 bg-amber-50 text-amber-700",
    blue: "border border-sky-200 bg-sky-50 text-sky-700",
    slate: "border border-zinc-200 bg-zinc-100 text-zinc-700",
  };
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ${map[variant]}`}>{children}</span>
  );
}

const INPUT_CLASS =
  "h-9 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent";
const BTN_PRIMARY =
  "inline-flex items-center h-9 px-3 rounded-md bg-zinc-900 text-white text-sm font-medium hover:bg-zinc-800 disabled:opacity-50";
const BTN_SECONDARY =
  "inline-flex items-center h-9 px-3 rounded-md border border-zinc-300 bg-white text-zinc-700 text-sm font-medium hover:bg-zinc-50 disabled:opacity-50";

function formatAuthCodeInput(code: string): string {
  return `授權碼：[${code}]`;
}

function buildActivationMessage(code: AuthCode): string {
  const lines = [
    "已幫你開通授權碼，請輸入以下內容完成啟用：",
    formatAuthCodeInput(code.code),
    "",
    `平台：${code.platform}`,
    `會員帳號：${code.member_account}`,
  ];
  if (code.duration_days === 0) {
    lines.push("方案效期：永久");
  } else {
    lines.push(`方案天數：${code.duration_days} 天`);
  }
  return lines.join("\n");
}

function SummaryStat({
  label,
  value,
  tone,
}: {
  label: string;
  value: string | number;
  tone: "slate" | "green" | "amber" | "blue";
}) {
  const toneClass = {
    slate: "border-zinc-200 bg-white text-zinc-700",
    green: "border-emerald-200 bg-emerald-50 text-emerald-700",
    amber: "border-amber-200 bg-amber-50 text-amber-700",
    blue: "border-sky-200 bg-sky-50 text-sky-700",
  }[tone];

  return (
    <div className={`rounded-md border px-3 py-2.5 ${toneClass}`}>
      <p className="text-[11px] font-semibold tracking-[0.14em]">{label}</p>
      <p className="mt-1.5 text-lg font-semibold leading-none">{value}</p>
    </div>
  );
}

function FilterButton({
  active,
  label,
  onClick,
}: {
  active: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`h-9 rounded-md border px-3 text-sm font-medium transition ${
        active
          ? "border-zinc-900 bg-zinc-900 text-white"
          : "border-zinc-300 bg-white text-zinc-700 hover:bg-zinc-50"
      }`}
    >
      {label}
    </button>
  );
}

function CopyButton({
  text,
  label,
  copiedKey,
  currentCopied,
  onCopy,
}: {
  text: string;
  label: string;
  copiedKey: string;
  currentCopied: string | null;
  onCopy: (text: string, key: string) => void;
}) {
  const isCopied = currentCopied === copiedKey;
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onCopy(text, copiedKey);
      }}
      className="inline-flex items-center gap-1 rounded-md border border-zinc-200 bg-white px-2 py-1 text-[11px] text-zinc-600 transition hover:border-zinc-300 hover:bg-zinc-50"
      title={`複製${label}`}
    >
      {isCopied ? <IconCheck size={11} className="text-emerald-600" /> : <IconCopy size={11} />}
      <span>{isCopied ? "已複製" : label}</span>
    </button>
  );
}

function Toast({ message }: { message: string }) {
  if (!message) return null;
  return (
    <div className="fixed bottom-5 right-5 z-50 rounded-md border border-emerald-200 bg-white px-4 py-3 text-sm font-medium text-emerald-700 shadow-lg">
      {message}
    </div>
  );
}

export default function SportbotCodesTab() {
  const PROXY_BASE = `${useServicePrefix("sportbot")}/api/admin`;
  const [codes, setCodes] = useState<AuthCode[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState("");
  const [copied, setCopied] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [agentFilter, setAgentFilter] = useState<string>("all");
  const [form, setForm] = useState<CreateCodePayload>(DEFAULT_FORM);
  const [showForm, setShowForm] = useState(false);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);

  const showToast = (message: string) => {
    setToast(message);
    setTimeout(() => setToast(""), 2500);
  };

  const handleCopy = (text: string, key: string) => {
    void navigator.clipboard.writeText(text);
    setCopied(key);
    setTimeout(() => setCopied(null), 1500);
  };

  const load = async () => {
    setLoading(true);
    try {
      const [codesRes, agentsRes] = await Promise.all([
        apiFetch<{ codes: AuthCode[] }>(`${PROXY_BASE}/codes`),
        apiFetch<{ agents: Agent[] }>(`${PROXY_BASE}/agents`),
      ]);
      setCodes(codesRes.codes);
      setAgents(agentsRes.agents);
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : "載入失敗");
    } finally {
      setLoading(false);
    }
  };

  const agentMap = useMemo(() => {
    const map = new Map<number, Agent>();
    for (const agent of agents) {
      map.set(agent.id, agent);
    }
    return map;
  }, [agents]);

  useEffect(() => {
    let cancelled = false;

    const initialize = async () => {
      setLoading(true);
      try {
        const [codesRes, agentsRes] = await Promise.all([
          apiFetch<{ codes: AuthCode[] }>(`${PROXY_BASE}/codes`),
          apiFetch<{ agents: Agent[] }>(`${PROXY_BASE}/agents`),
        ]);
        if (cancelled) return;
        setCodes(codesRes.codes);
        setAgents(agentsRes.agents);
      } catch (err) {
        if (!cancelled) {
          showToast(err instanceof ApiError ? err.message : "載入失敗");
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
      total: codes.length,
      active: codes.filter((code) => code.is_active).length,
      inactive: codes.filter((code) => !code.is_active).length,
      exhausted: codes.filter((code) => code.used_count >= code.max_uses).length,
    }),
    [codes],
  );

  const filteredCodes = useMemo(() => {
    const keyword = query.trim().toLowerCase();

    return codes.filter((code) => {
      const matchesStatus =
        statusFilter === "all" ||
        (statusFilter === "active" && code.is_active) ||
        (statusFilter === "inactive" && !code.is_active);

      if (!matchesStatus) return false;

      const matchesAgent =
        agentFilter === "all" ||
        (code.agent_id != null && String(code.agent_id) === agentFilter);

      if (!matchesAgent) return false;

      if (!keyword) return true;

      const agentCode = code.agent_id ? agentMap.get(code.agent_id)?.agent_code ?? "" : "";
      return [code.platform, code.member_account, code.code, code.note, agentCode]
        .join(" ")
        .toLowerCase()
        .includes(keyword);
    });
  }, [codes, query, statusFilter, agentFilter, agentMap]);

  const handleCreate = async () => {
    if (!form.member_account.trim()) {
      showToast("請輸入會員帳號");
      return;
    }
    setSaving(true);
    try {
      const { code } = await apiFetch<{ code: AuthCode }>(`${PROXY_BASE}/codes`, {
        method: "POST",
        body: form,
      });
      showToast(`授權碼已建立：${code.code}`);
      setForm(DEFAULT_FORM);
      setShowForm(false);
      await load();
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : "建立失敗");
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async (code: AuthCode) => {
    if (!confirm(`確定要${code.is_active ? "停用" : "啟用"}授權碼 ${code.code}？`)) return;
    try {
      await apiFetch(`${PROXY_BASE}/codes/${code.id}`, {
        method: "PATCH",
        body: { is_active: !code.is_active },
      });
      showToast(code.is_active ? "已停用" : "已啟用");
      await load();
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : "操作失敗");
    }
  };

  const handleDelete = async (id: number) => {
    if (!confirm("確定要刪除此授權碼？")) return;
    try {
      await apiFetch(`${PROXY_BASE}/codes/${id}`, { method: "DELETE" });
      showToast("已刪除");
      await load();
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : "刪除失敗");
    }
  };

  const cancelForm = () => {
    setShowForm(false);
    setForm(DEFAULT_FORM);
  };

  return (
    <>
      <section className="rounded-lg border border-zinc-200 bg-white">
        <div className="flex items-start justify-between gap-4 border-b border-zinc-200 px-4 py-3 sm:px-5">
          <div className="space-y-1">
            <h2 className="text-sm font-semibold text-zinc-900">授權碼管理</h2>
            <p className="text-xs leading-5 text-zinc-500">建立、管理授權碼與啟用訊息</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              className={`${BTN_SECONDARY} gap-1.5`}
              onClick={() => void load()}
              disabled={loading}
            >
              <IconRefresh className={loading ? "animate-spin" : ""} />
              <span>重新整理</span>
            </button>
            <button
              type="button"
              className={`${BTN_PRIMARY} gap-1.5`}
              onClick={() => {
                cancelForm();
                setShowForm(true);
              }}
            >
              <IconPlus />
              <span>建立授權碼</span>
            </button>
          </div>
        </div>

        <div className="px-4 py-4 sm:px-5">
          {showForm && (
            <div className="mb-4 space-y-3 rounded-md border border-zinc-200 bg-zinc-50 p-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-zinc-900">建立授權碼</h3>
                <button type="button" onClick={cancelForm} className="text-zinc-400 hover:text-zinc-700">
                  <IconX size={16} />
                </button>
              </div>

              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-zinc-700">所屬代理</span>
                  <select
                    className={INPUT_CLASS}
                    value={form.agent_id ?? ""}
                    onChange={(e) =>
                      setForm({ ...form, agent_id: e.target.value ? Number(e.target.value) : undefined })
                    }
                  >
                    <option value="">無（不綁定代理）</option>
                    {agents
                      .filter((a) => a.is_active)
                      .map((agent) => (
                        <option key={agent.id} value={agent.id}>
                          {agent.agent_code}
                          {agent.name ? ` - ${agent.name}` : ""}
                        </option>
                      ))}
                  </select>
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-medium text-zinc-700">平台</span>
                  <select
                    className={INPUT_CLASS}
                    value={form.platform}
                    onChange={(e) => setForm({ ...form, platform: e.target.value })}
                  >
                    {PLATFORM_OPTIONS.map((platform) => (
                      <option key={platform} value={platform}>
                        {platform}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-medium text-zinc-700">會員帳號</span>
                  <input
                    className={INPUT_CLASS}
                    value={form.member_account}
                    onChange={(e) => setForm({ ...form, member_account: e.target.value })}
                    placeholder="輸入會員帳號"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-medium text-zinc-700">自訂授權碼</span>
                  <input
                    className={INPUT_CLASS}
                    value={form.custom_code}
                    onChange={(e) => setForm({ ...form, custom_code: e.target.value })}
                    placeholder="留空則自動產生"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="flex items-center gap-2 text-xs font-medium text-zinc-700">
                    有效天數 {form.duration_days === 0 && <Badge variant="blue">永久</Badge>}
                  </span>
                  <input
                    type="number"
                    min={0}
                    className={INPUT_CLASS}
                    value={form.duration_days}
                    onChange={(e) => setForm({ ...form, duration_days: Number(e.target.value) })}
                    disabled={form.duration_days === 0}
                  />
                </label>

                <div className="flex items-end">
                  <label className="flex items-center gap-2 pb-2 text-sm text-zinc-700">
                    <input
                      type="checkbox"
                      className="h-4 w-4 rounded border-zinc-300 text-zinc-900 focus:ring-2 focus:ring-zinc-900"
                      checked={form.duration_days === 0}
                      onChange={(e) => setForm({ ...form, duration_days: e.target.checked ? 0 : 30 })}
                    />
                    永久授權
                  </label>
                </div>

                <label className="block space-y-1 sm:col-span-2 lg:col-span-3">
                  <span className="text-xs font-medium text-zinc-700">備註</span>
                  <input
                    className={INPUT_CLASS}
                    value={form.note}
                    onChange={(e) => setForm({ ...form, note: e.target.value })}
                    placeholder="用途說明"
                  />
                </label>
              </div>

              <div className="flex justify-end gap-2">
                <button type="button" className={BTN_SECONDARY} onClick={cancelForm}>
                  取消
                </button>
                <button
                  type="button"
                  className={BTN_PRIMARY}
                  onClick={() => void handleCreate()}
                  disabled={saving || !form.member_account.trim()}
                >
                  {saving ? "建立中..." : "建立"}
                </button>
              </div>
            </div>
          )}

          {/* Stats */}
          <div className="mb-3 grid grid-cols-2 gap-2 md:grid-cols-4">
            <SummaryStat label="總數" value={stats.total} tone="slate" />
            <SummaryStat label="啟用中" value={stats.active} tone="green" />
            <SummaryStat label="已停用" value={stats.inactive} tone="blue" />
            <SummaryStat label="已用盡" value={stats.exhausted} tone="amber" />
          </div>

          {/* Search & Filters */}
          <div className="mb-3 flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-1 items-center gap-2">
              <div className="relative flex-1 lg:max-w-sm">
                <IconSearch
                  size={14}
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400"
                />
                <input
                  className={`${INPUT_CLASS} pl-9`}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="搜尋平台、會員、授權碼、代理"
                />
              </div>
              <div className="relative">
                <IconFilter
                  size={14}
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400"
                />
                <select
                  className={`${INPUT_CLASS} pl-9 pr-8 text-sm`}
                  value={agentFilter}
                  onChange={(e) => setAgentFilter(e.target.value)}
                >
                  <option value="all">全部代理</option>
                  {agents.map((agent) => (
                    <option key={agent.id} value={String(agent.id)}>
                      {agent.agent_code}
                      {agent.name ? ` - ${agent.name}` : ""}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              {STATUS_FILTERS.map((filter) => (
                <FilterButton
                  key={filter.id}
                  active={statusFilter === filter.id}
                  label={filter.label}
                  onClick={() => setStatusFilter(filter.id)}
                />
              ))}
            </div>
          </div>

          {/* Code list */}
          {loading && codes.length === 0 ? (
            <p className="py-8 text-center text-sm text-zinc-500">載入中...</p>
          ) : filteredCodes.length === 0 ? (
            <p className="py-8 text-center text-sm text-zinc-500">目前沒有符合條件的授權碼</p>
          ) : (
            <div className="space-y-2">
              {filteredCodes.map((code) => {
                const agent = code.agent_id ? agentMap.get(code.agent_id) : undefined;
                const isExpanded = expandedId === code.id;
                const activationMsg = buildActivationMessage(code);
                return (
                  <div
                    key={code.id}
                    className="cursor-pointer rounded-md border border-zinc-200 bg-white transition hover:border-zinc-300 hover:bg-zinc-50"
                    onClick={() => setExpandedId(isExpanded ? null : code.id)}
                  >
                    {/* Header row */}
                    <div className="flex items-center gap-3 px-4 py-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-sm font-semibold text-zinc-900">
                            {code.code}
                          </span>
                          <Badge variant={code.is_active ? "green" : "red"}>
                            {code.is_active ? "啟用中" : "已停用"}
                          </Badge>
                          {code.used_count >= code.max_uses && (
                            <Badge variant="yellow">已使用</Badge>
                          )}
                          {agent && <Badge variant="blue">{agent.agent_code}</Badge>}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-zinc-500">
                          <span>{code.platform}</span>
                          <span>{code.member_account}</span>
                          <span>{code.duration_days === 0 ? "永久" : `${code.duration_days} 天`}</span>
                          <span>
                            用量 {code.used_count}/{code.max_uses}
                          </span>
                          {code.note && <span className="text-zinc-400">| {code.note}</span>}
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1" onClick={(e) => e.stopPropagation()}>
                        <CopyButton
                          text={formatAuthCodeInput(code.code)}
                          label="授權碼"
                          copiedKey={`code-${code.id}`}
                          currentCopied={copied}
                          onCopy={handleCopy}
                        />
                        <CopyButton
                          text={activationMsg}
                          label="完整訊息"
                          copiedKey={`msg-${code.id}`}
                          currentCopied={copied}
                          onCopy={handleCopy}
                        />
                        <button
                          type="button"
                          onClick={() => void handleToggle(code)}
                          className="rounded-md p-1.5 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-700"
                          title={code.is_active ? "停用" : "啟用"}
                        >
                          {code.is_active ? (
                            <span className="text-emerald-600">
                              <IconToggleOn />
                            </span>
                          ) : (
                            <IconToggleOff />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDelete(code.id)}
                          className="rounded-md p-1.5 text-zinc-500 hover:bg-rose-50 hover:text-rose-600"
                          title="刪除"
                        >
                          <IconTrash />
                        </button>
                      </div>

                      {isExpanded ? (
                        <IconChevronUp size={15} className="shrink-0 text-zinc-400" />
                      ) : (
                        <IconChevronDown size={15} className="shrink-0 text-zinc-400" />
                      )}
                    </div>

                    {/* Expandable message preview */}
                    {isExpanded && (
                      <div className="border-t border-zinc-200 px-4 py-2.5" onClick={(e) => e.stopPropagation()}>
                        <div className="rounded-md border border-zinc-200 bg-zinc-50 p-3">
                          <p className="mb-1 text-[11px] font-semibold text-zinc-500">
                            發送給用戶的啟用訊息
                          </p>
                          <p className="whitespace-pre-wrap text-[12px] leading-relaxed text-zinc-700">
                            {activationMsg}
                          </p>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      <Toast message={toast} />
    </>
  );
}
