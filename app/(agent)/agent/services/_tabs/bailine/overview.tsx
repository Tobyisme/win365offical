"use client";

// bailine / overview — ported from upstream BacOverviewTab.tsx.
//
// API calls route through the win369 admin-proxy via the shared apiFetch
// client. Upstream Card/Badge/Toast primitives are inlined as plain zinc
// Tailwind surfaces; lucide-react icons are replaced with small glyphs.

import { useEffect, useMemo, useState } from "react";

import { ApiError } from "@/app/lib/api";

import { useBailineApi } from "./_lib/api";
import type { BacAgent, BacUser } from "./_lib/api";

/* ───────── helpers ───────── */

type UserStatus = "not_started" | "active" | "expired";

function getUserStatus(user: BacUser): UserStatus {
  if (!user.first_used_at) return "not_started";
  if (user.expires_at && new Date(user.expires_at).getTime() > Date.now())
    return "active";
  return "expired";
}

function statusLabel(s: UserStatus): string {
  if (s === "not_started") return "尚未開始";
  if (s === "active") return "使用中";
  return "已到期";
}

type BadgeVariant = "blue" | "green" | "red" | "slate" | "amber";

function statusVariant(s: UserStatus): BadgeVariant {
  if (s === "not_started") return "blue";
  if (s === "active") return "green";
  return "red";
}

function remainingText(user: BacUser): string {
  const s = getUserStatus(user);
  if (s === "not_started") return `${user.total_hours}h（未啟用）`;
  if (s === "expired") return "已到期";
  if (!user.expires_at) return "—";
  const ms = new Date(user.expires_at).getTime() - Date.now();
  if (ms <= 0) return "已到期";
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  if (h >= 24) return `${Math.floor(h / 24)}天${h % 24}h`;
  return `${h}h${m}m`;
}

function formatDate(d: string | null): string {
  if (!d) return "—";
  const date = new Date(d);
  if (isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("zh-TW");
}

function toDateInputValue(d: string | null): string {
  if (!d) return "";
  const date = new Date(d);
  if (isNaN(date.getTime())) return "";
  return date.toISOString().slice(0, 10);
}

/* ───────── inline UI primitives ───────── */

function Card({
  title,
  description,
  action,
  children,
}: {
  title: string;
  description?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-md border border-zinc-200 bg-white">
      <header className="flex items-start justify-between gap-2 border-b border-zinc-100 px-4 py-3">
        <div>
          <h3 className="text-sm font-semibold text-zinc-900">{title}</h3>
          {description && (
            <p className="mt-0.5 text-xs text-zinc-500">{description}</p>
          )}
        </div>
        {action}
      </header>
      <div className="p-4">{children}</div>
    </section>
  );
}

function Badge({
  variant,
  children,
}: {
  variant: BadgeVariant;
  children: React.ReactNode;
}) {
  const classes: Record<BadgeVariant, string> = {
    blue: "bg-sky-50 text-sky-700 border-sky-200",
    green: "bg-emerald-50 text-emerald-700 border-emerald-200",
    red: "bg-rose-50 text-rose-700 border-rose-200",
    slate: "bg-zinc-100 text-zinc-600 border-zinc-200",
    amber: "bg-amber-50 text-amber-700 border-amber-200",
  };
  return (
    <span
      className={`inline-flex items-center h-5 px-2 rounded-md border text-[11px] font-medium ${classes[variant]}`}
    >
      {children}
    </span>
  );
}

function Toast({ message }: { message: string }) {
  if (!message) return null;
  return (
    <div className="fixed bottom-6 right-6 z-50 rounded-md border border-zinc-200 bg-white px-4 py-2.5 text-sm font-medium text-zinc-800 shadow-lg">
      {message}
    </div>
  );
}

function Stat({
  label,
  value,
  tone,
}: {
  label: string;
  value: string | number;
  tone: "slate" | "green" | "amber" | "blue" | "red";
}) {
  const cls: Record<string, string> = {
    slate: "border-zinc-200 bg-white text-zinc-800",
    green: "border-emerald-200 bg-emerald-50 text-emerald-700",
    amber: "border-amber-200 bg-amber-50 text-amber-700",
    blue: "border-sky-200 bg-sky-50 text-sky-700",
    red: "border-rose-200 bg-rose-50 text-rose-700",
  };
  return (
    <div className={`rounded-md border px-3 py-2.5 ${cls[tone]}`}>
      <p className="text-[11px] font-semibold tracking-wide">{label}</p>
      <p className="mt-1 text-xl font-bold leading-none">{value}</p>
    </div>
  );
}

function SectionHeader({
  title,
  count,
  expanded,
  onToggle,
  children,
}: {
  title: string;
  count: number;
  expanded: boolean;
  onToggle: () => void;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-3">
      <button
        type="button"
        onClick={onToggle}
        className="inline-flex items-center gap-2 text-sm font-semibold text-zinc-800 hover:text-zinc-900"
      >
        <span>{title}</span>
        <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-xs font-semibold text-zinc-600">
          {count}
        </span>
        <span
          className={`inline-block transition-transform ${expanded ? "rotate-90" : ""}`}
          aria-hidden="true"
        >
          ▸
        </span>
      </button>
      <div className="flex-1" />
      {children}
    </div>
  );
}

/* ───────── Main ───────── */

type Panel = "agents" | "users";
type ModalState =
  | null
  | { type: "createAgent" }
  | { type: "editAgent"; agent: BacAgent }
  | { type: "editUser"; user: BacUser }
  | { type: "addTime"; user: BacUser }
  | { type: "notify"; user: BacUser };

export default function BailineOverviewTab() {
  const bailineApi = useBailineApi();
  const [agents, setAgents] = useState<BacAgent[]>([]);
  const [users, setUsers] = useState<BacUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState("");

  const [expanded, setExpanded] = useState<Record<Panel, boolean>>({
    agents: true,
    users: true,
  });
  const togglePanel = (p: Panel) =>
    setExpanded((prev) => ({ ...prev, [p]: !prev[p] }));

  const [modal, setModal] = useState<ModalState>(null);

  const [agentForm, setAgentForm] = useState({
    agent_code: "",
    name: "",
    is_active: true,
  });
  const [userEditForm, setUserEditForm] = useState({
    total_hours: 10,
    expires_at: "",
  });
  const [addTimeForm, setAddTimeForm] = useState({ hours: 1, notify: true });
  const [notifyMsg, setNotifyMsg] = useState("");
  const [saving, setSaving] = useState(false);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(""), 2500);
  };

  const load = async () => {
    setLoading(true);
    try {
      const [a, u] = await Promise.all([
        bailineApi.agents.list(),
        bailineApi.users.list(),
      ]);
      setAgents(a.agents);
      setUsers(u.users);
    } catch {
      showToast("載入失敗");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    const init = async () => {
      setLoading(true);
      try {
        const [a, u] = await Promise.all([
          bailineApi.agents.list(),
          bailineApi.users.list(),
        ]);
        if (cancelled) return;
        setAgents(a.agents);
        setUsers(u.users);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void init();
    return () => {
      cancelled = true;
    };
  }, [bailineApi]);

  const userStats = useMemo(
    () => ({
      total: users.length,
      active: users.filter((u) => getUserStatus(u) === "active").length,
      notStarted: users.filter((u) => getUserStatus(u) === "not_started")
        .length,
      expired: users.filter((u) => getUserStatus(u) === "expired").length,
    }),
    [users],
  );

  const handleSave = async () => {
    setSaving(true);
    try {
      if (modal?.type === "createAgent") {
        if (!agentForm.agent_code.trim() || !agentForm.name.trim()) {
          showToast("請填入代理編號和名稱");
          setSaving(false);
          return;
        }
        await bailineApi.agents.create({
          agent_code: agentForm.agent_code.trim(),
          name: agentForm.name.trim(),
        });
        showToast("代理已建立");
      } else if (modal?.type === "editAgent") {
        await bailineApi.agents.update(modal.agent.id, {
          name: agentForm.name.trim(),
          is_active: agentForm.is_active,
        });
        showToast("已更新");
      } else if (modal?.type === "editUser") {
        await bailineApi.users.update(modal.user.id, {
          total_hours: userEditForm.total_hours,
          expires_at: userEditForm.expires_at
            ? new Date(userEditForm.expires_at).toISOString()
            : undefined,
        });
        showToast("已更新");
      } else if (modal?.type === "addTime") {
        await bailineApi.users.addTime(
          modal.user.id,
          addTimeForm.hours,
          addTimeForm.notify,
        );
        showToast(`已加 ${addTimeForm.hours} 小時`);
      } else if (modal?.type === "notify") {
        if (!notifyMsg.trim()) {
          showToast("請輸入訊息");
          setSaving(false);
          return;
        }
        await bailineApi.users.notify(modal.user.id, notifyMsg.trim());
        showToast("已發送推播");
      }
      setModal(null);
      await load();
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : "操作失敗");
    } finally {
      setSaving(false);
    }
  };

  const openCreateAgent = () => {
    setAgentForm({ agent_code: "", name: "", is_active: true });
    setModal({ type: "createAgent" });
  };
  const openEditAgent = (a: BacAgent) => {
    setAgentForm({ agent_code: a.agent_code, name: a.name, is_active: a.is_active });
    setModal({ type: "editAgent", agent: a });
  };
  const openEditUser = (u: BacUser) => {
    setUserEditForm({
      total_hours: u.total_hours,
      expires_at: toDateInputValue(u.expires_at),
    });
    setModal({ type: "editUser", user: u });
  };
  const openAddTime = (u: BacUser) => {
    setAddTimeForm({ hours: 1, notify: true });
    setModal({ type: "addTime", user: u });
  };
  const openNotify = (u: BacUser) => {
    setNotifyMsg("");
    setModal({ type: "notify", user: u });
  };

  const handleToggleAgent = async (a: BacAgent) => {
    try {
      await bailineApi.agents.update(a.id, { is_active: !a.is_active });
      showToast(a.is_active ? "已停用" : "已啟用");
      await load();
    } catch {
      showToast("操作失敗");
    }
  };
  const handleDeleteAgent = async (a: BacAgent) => {
    if (a.user_count > 0) {
      showToast("此代理仍有用戶，無法刪除");
      return;
    }
    if (!confirm(`確定刪除「${a.name}」？`)) return;
    try {
      await bailineApi.agents.delete(a.id);
      showToast("已刪除");
      await load();
    } catch {
      showToast("刪除失敗");
    }
  };
  const handleToggleUser = async (u: BacUser) => {
    if (!confirm(`確定${u.is_active ? "停用" : "啟用"} ${u.line_display_name ?? u.line_user_id}？`))
      return;
    try {
      await bailineApi.users.toggle(u.id);
      showToast(u.is_active ? "已停用" : "已啟用");
      await load();
    } catch {
      showToast("操作失敗");
    }
  };

  const inputClass =
    "h-9 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent";
  const btnPrimary =
    "inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-md bg-zinc-900 text-white text-sm font-medium hover:bg-zinc-800 transition-colors disabled:opacity-50";
  const btnSecondary =
    "inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-md border border-zinc-200 bg-white text-sm font-medium text-zinc-700 hover:bg-zinc-100 transition-colors disabled:opacity-50";

  return (
    <div className="space-y-4">
      {/* Stats row */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <Stat label="代理" value={agents.length} tone="slate" />
        <Stat label="用戶" value={userStats.total} tone="slate" />
        <Stat label="使用中" value={userStats.active} tone="green" />
        <Stat label="尚未開始" value={userStats.notStarted} tone="blue" />
        <Stat label="已到期" value={userStats.expired} tone="red" />
      </div>

      <Card
        title="營運總覽"
        description="代理與用戶一站管理"
        action={
          <button
            type="button"
            className={btnSecondary}
            onClick={() => void load()}
            disabled={loading}
          >
            {loading ? "載入中…" : "重新整理"}
          </button>
        }
      >
        {loading && agents.length === 0 ? (
          <p className="py-12 text-center text-sm text-zinc-500">載入中...</p>
        ) : (
          <div className="space-y-6">
            <div className="space-y-3">
              <SectionHeader
                title="代理"
                count={agents.length}
                expanded={expanded.agents}
                onToggle={() => togglePanel("agents")}
              >
                <button
                  type="button"
                  className={btnPrimary + " h-8 text-xs"}
                  onClick={openCreateAgent}
                >
                  + 新增代理
                </button>
              </SectionHeader>
              {expanded.agents &&
                (agents.length === 0 ? (
                  <p className="py-4 text-center text-xs text-zinc-400">
                    尚無代理
                  </p>
                ) : (
                  <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {agents.map((a) => (
                      <div
                        key={a.id}
                        className="rounded-md border border-zinc-200 bg-white px-4 py-3"
                      >
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs text-zinc-400">
                            {a.agent_code}
                          </span>
                          <span className="text-sm font-semibold text-zinc-900">
                            {a.name}
                          </span>
                          <Badge variant={a.is_active ? "green" : "red"}>
                            {a.is_active ? "啟用" : "停用"}
                          </Badge>
                        </div>
                        <div className="mt-1.5 text-xs text-zinc-500">
                          {a.user_count} 位用戶
                        </div>
                        <div className="mt-2.5 flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditAgent(a)}
                            className="inline-flex items-center gap-1 rounded-md border border-zinc-200 bg-white px-2 py-1 text-[11px] font-medium text-zinc-700 hover:bg-zinc-100"
                          >
                            編輯
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleToggleAgent(a)}
                            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium ${
                              a.is_active
                                ? "border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100"
                                : "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                            }`}
                          >
                            {a.is_active ? "停用" : "啟用"}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteAgent(a)}
                            disabled={a.user_count > 0}
                            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium ${
                              a.user_count > 0
                                ? "cursor-not-allowed border-zinc-100 text-zinc-300"
                                : "border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100"
                            }`}
                          >
                            刪除
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                ))}
            </div>

            <hr className="border-zinc-100" />

            <div className="space-y-3">
              <SectionHeader
                title="用戶"
                count={users.length}
                expanded={expanded.users}
                onToggle={() => togglePanel("users")}
              />
              {expanded.users &&
                (users.length === 0 ? (
                  <p className="py-4 text-center text-xs text-zinc-400">
                    尚無用戶
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {users.map((u) => {
                      const s = getUserStatus(u);
                      return (
                        <div
                          key={u.id}
                          className="rounded-md border border-zinc-200 bg-white px-4 py-3"
                        >
                          <div className="flex items-start gap-3">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-sm font-semibold text-zinc-900">
                                  {u.line_display_name ?? u.line_user_id}
                                </span>
                                <Badge variant={statusVariant(s)}>
                                  {statusLabel(s)}
                                </Badge>
                                {!u.is_active && <Badge variant="red">已停用</Badge>}
                                {u.has_used_trial && (
                                  <Badge variant="slate">已試用</Badge>
                                )}
                              </div>
                              <div className="mt-1 flex flex-wrap gap-x-3 text-xs text-zinc-500">
                                <span className="font-medium text-zinc-700">
                                  剩餘 {remainingText(u)}
                                </span>
                                <span>{u.total_hours}h 額度</span>
                                {u.expires_at && (
                                  <span>到期 {formatDate(u.expires_at)}</span>
                                )}
                              </div>
                            </div>
                            <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => openAddTime(u)}
                                className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-100"
                              >
                                加時間
                              </button>
                              <button
                                type="button"
                                onClick={() => openNotify(u)}
                                className="inline-flex items-center gap-1 rounded-md border border-sky-200 bg-sky-50 px-2.5 py-1.5 text-xs font-medium text-sky-700 hover:bg-sky-100"
                              >
                                推播
                              </button>
                              <button
                                type="button"
                                onClick={() => openEditUser(u)}
                                className="inline-flex items-center gap-1 rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-100"
                              >
                                編輯
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleToggleUser(u)}
                                className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1.5 text-xs font-medium ${
                                  u.is_active
                                    ? "border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100"
                                    : "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                                }`}
                              >
                                {u.is_active ? "停用" : "啟用"}
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ))}
            </div>
          </div>
        )}
      </Card>

      {/* Modal */}
      {modal && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/40 backdrop-blur-sm">
          <div className="w-full max-w-md overflow-hidden rounded-md border border-zinc-200 bg-white shadow-lg">
            <div className="flex items-center justify-between border-b border-zinc-200 px-5 py-4">
              <h3 className="text-sm font-semibold text-zinc-900">
                {modal.type === "createAgent" && "新增代理"}
                {modal.type === "editAgent" &&
                  `編輯代理：${modal.agent.name}`}
                {modal.type === "editUser" &&
                  `編輯用戶：${modal.user.line_display_name ?? modal.user.line_user_id}`}
                {modal.type === "addTime" &&
                  `加時間：${modal.user.line_display_name ?? modal.user.line_user_id}`}
                {modal.type === "notify" &&
                  `推播訊息：${modal.user.line_display_name ?? modal.user.line_user_id}`}
              </h3>
              <button
                type="button"
                onClick={() => setModal(null)}
                className="text-lg text-zinc-400 hover:text-zinc-700"
                aria-label="關閉"
              >
                ×
              </button>
            </div>

            <div className="space-y-3 px-5 py-4">
              {(modal.type === "createAgent" || modal.type === "editAgent") && (
                <>
                  {modal.type === "createAgent" && (
                    <label className="block space-y-1">
                      <span className="text-xs font-medium text-zinc-700">
                        代理編號 *
                      </span>
                      <input
                        className={inputClass}
                        value={agentForm.agent_code}
                        onChange={(e) =>
                          setAgentForm({
                            ...agentForm,
                            agent_code: e.target.value,
                          })
                        }
                        placeholder="例如 A001"
                      />
                    </label>
                  )}
                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-zinc-700">
                      代理名稱 *
                    </span>
                    <input
                      className={inputClass}
                      value={agentForm.name}
                      onChange={(e) =>
                        setAgentForm({ ...agentForm, name: e.target.value })
                      }
                    />
                  </label>
                  {modal.type === "editAgent" && (
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={agentForm.is_active}
                        onChange={(e) =>
                          setAgentForm({
                            ...agentForm,
                            is_active: e.target.checked,
                          })
                        }
                        className="h-4 w-4 rounded border-zinc-300"
                      />
                      <span className="text-xs font-medium text-zinc-700">
                        啟用
                      </span>
                    </label>
                  )}
                </>
              )}

              {modal.type === "editUser" && (
                <>
                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-zinc-700">
                      總時數（小時）
                    </span>
                    <input
                      type="number"
                      min={0}
                      step={0.5}
                      className={inputClass}
                      value={userEditForm.total_hours}
                      onChange={(e) =>
                        setUserEditForm({
                          ...userEditForm,
                          total_hours: Number(e.target.value),
                        })
                      }
                    />
                    <p className="text-[11px] text-zinc-400">直接覆蓋，非累加</p>
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-zinc-700">到期日</span>
                    <input
                      type="date"
                      className={inputClass}
                      value={userEditForm.expires_at}
                      onChange={(e) =>
                        setUserEditForm({
                          ...userEditForm,
                          expires_at: e.target.value,
                        })
                      }
                    />
                  </label>
                </>
              )}

              {modal.type === "addTime" && (
                <>
                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-zinc-700">
                      增加時數
                    </span>
                    <input
                      type="number"
                      min={0.5}
                      step={0.5}
                      className={inputClass}
                      value={addTimeForm.hours}
                      onChange={(e) =>
                        setAddTimeForm({
                          ...addTimeForm,
                          hours: Number(e.target.value),
                        })
                      }
                    />
                    <p className="text-[11px] text-zinc-400">
                      支援小數，0.5 = 30 分鐘
                    </p>
                  </label>
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={addTimeForm.notify}
                      onChange={(e) =>
                        setAddTimeForm({
                          ...addTimeForm,
                          notify: e.target.checked,
                        })
                      }
                      className="h-4 w-4 rounded border-zinc-300"
                    />
                    <span className="text-xs font-medium text-zinc-700">
                      推播通知用戶
                    </span>
                  </label>
                </>
              )}

              {modal.type === "notify" && (
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-zinc-700">
                    訊息內容
                  </span>
                  <textarea
                    className={inputClass + " min-h-[100px] resize-y py-2"}
                    value={notifyMsg}
                    onChange={(e) => setNotifyMsg(e.target.value)}
                    placeholder="輸入要推播給用戶的訊息..."
                  />
                </label>
              )}
            </div>

            <div className="flex justify-end gap-2 border-t border-zinc-200 px-5 py-4">
              <button
                type="button"
                className={btnSecondary}
                onClick={() => setModal(null)}
              >
                取消
              </button>
              <button
                type="button"
                className={btnPrimary}
                onClick={() => void handleSave()}
                disabled={saving}
              >
                {saving
                  ? "處理中..."
                  : modal.type === "addTime"
                    ? `加 ${addTimeForm.hours} 小時`
                    : modal.type === "notify"
                      ? "發送"
                      : "儲存"}
              </button>
            </div>
          </div>
        </div>
      )}

      <Toast message={toast} />
    </div>
  );
}
