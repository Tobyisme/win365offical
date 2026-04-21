"use client";

// Ported from sportbot AgentsTab.tsx. All HTTP calls go through the win369
// admin proxy via ./_lib/api (apiFetch wrapper); lucide-react icons are
// replaced by the inline SVG shims in ./_lib/icons; Badge/Card/Toast and
// input/btn utility classes come from ./_lib/ui since win369 intentionally
// does not ship upstream's global slate palette.

import { useEffect, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Pencil,
  Plus,
  Power,
  PowerOff,
  RefreshCw,
  Trash2,
  X,
} from "./_lib/icons";
import {
  useSportbotApi,
  type Agent,
  type AgentBinding,
  type CreateAgentPayload,
  type UpdateAgentPayload,
} from "./_lib/api";
import {
  Badge,
  Card,
  Toast,
  INPUT_CLASS,
  BTN_PRIMARY,
  BTN_SECONDARY,
} from "./_lib/ui";

const EMPTY_FORM: CreateAgentPayload = {
  agent_code: "",
  name: "",
  welcome_message: "",
  platform_inquiry_reply: "",
};

function buildAgentBindingMessage(agentCode: string): string {
  return `代理編號：${agentCode}`;
}

function buildFullOnboardingMessage(agent: Agent): string {
  const lines = [
    "請依照以下步驟完成綁定：",
    "",
    "Step 1 - 輸入代理編號",
    buildAgentBindingMessage(agent.agent_code),
    "",
    "Step 2 - 輸入授權碼",
    "授權碼：[你的授權碼]",
  ];
  return lines.join("\n");
}

function CopyableBlock({
  label,
  content,
  copiedKey,
  currentCopied,
  onCopy,
  disabled,
}: {
  label: string;
  content: string;
  copiedKey: string;
  currentCopied: string | null;
  onCopy: (text: string, key: string) => void;
  disabled?: boolean;
}) {
  const isCopied = currentCopied === copiedKey;
  return (
    <div className="rounded-lg border border-slate-100 bg-slate-50/60 p-2.5">
      <div className="flex items-center justify-between">
        <p className="text-[11px] font-semibold text-slate-400">{label}</p>
        {!disabled && (
          <button
            type="button"
            onClick={() => onCopy(content, copiedKey)}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-slate-400 transition hover:bg-white hover:text-slate-600"
          >
            {isCopied ? (
              <Check size={11} className="text-emerald-500" />
            ) : (
              <Copy size={11} />
            )}
            <span>{isCopied ? "已複製" : "複製"}</span>
          </button>
        )}
      </div>
      <p
        className={`mt-1 whitespace-pre-wrap text-[12px] leading-relaxed ${disabled ? "text-slate-300" : "text-slate-600"}`}
      >
        {content}
      </p>
    </div>
  );
}

export default function AgentsTab() {
  const api = useSportbotApi();
  const [agents, setAgents] = useState<Agent[]>([]);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState<CreateAgentPayload>({ ...EMPTY_FORM });
  const [editingId, setEditingId] = useState<number | null>(null);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [bindings, setBindings] = useState<AgentBinding[]>([]);
  const [loadingBindings, setLoadingBindings] = useState(false);

  const handleCopy = (text: string, key: string) => {
    void navigator.clipboard.writeText(text);
    setCopied(key);
    setTimeout(() => setCopied(null), 1500);
  };

  const flash = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(""), 2400);
  };

  const load = async () => {
    setLoading(true);
    try {
      const { agents } = await api.agents.list();
      setAgents(agents);
    } catch {
      flash("載入代理失敗");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api]);

  const handleSave = async () => {
    const code = form.agent_code?.trim();
    if (!code) {
      flash("請輸入代理編號");
      return;
    }

    setSaving(true);
    try {
      if (editingId) {
        const payload: UpdateAgentPayload = {
          agent_code: form.agent_code,
          name: form.name,
          welcome_message: form.welcome_message,
          platform_inquiry_reply: form.platform_inquiry_reply,
        };
        await api.agents.update(editingId, payload);
        flash("代理已更新");
      } else {
        await api.agents.create(form);
        flash("代理已新增");
      }
      setShowForm(false);
      setEditingId(null);
      setForm({ ...EMPTY_FORM });
      await load();
    } catch (err) {
      flash(err instanceof Error ? err.message : "儲存失敗");
    } finally {
      setSaving(false);
    }
  };

  const handleEdit = (agent: Agent) => {
    setForm({
      agent_code: agent.agent_code,
      name: agent.name,
      welcome_message: agent.welcome_message,
      platform_inquiry_reply: agent.platform_inquiry_reply,
    });
    setEditingId(agent.id);
    setShowForm(true);
  };

  const handleToggle = async (agent: Agent) => {
    try {
      await api.agents.update(agent.id, { is_active: !agent.is_active });
      flash(agent.is_active ? "已停用" : "已啟用");
      await load();
    } catch (err) {
      flash(err instanceof Error ? err.message : "操作失敗");
    }
  };

  const handleDelete = async (agent: Agent) => {
    if (!confirm(`確定刪除代理「${agent.name || agent.agent_code}」？`)) return;
    try {
      await api.agents.delete(agent.id);
      flash("已刪除");
      await load();
    } catch (err) {
      flash(err instanceof Error ? err.message : "刪除失敗");
    }
  };

  const loadBindings = async (agentId: number) => {
    setLoadingBindings(true);
    try {
      const { bindings } = await api.agents.listBindings(agentId);
      setBindings(bindings);
    } catch {
      setBindings([]);
    } finally {
      setLoadingBindings(false);
    }
  };

  const handleExpand = async (agentId: number) => {
    if (expandedId === agentId) {
      setExpandedId(null);
      setBindings([]);
    } else {
      setExpandedId(agentId);
      await loadBindings(agentId);
    }
  };

  const handleUnbind = async (binding: AgentBinding) => {
    const name =
      binding.line_display_name || binding.line_user_id.slice(0, 12) + "...";
    if (!confirm(`確定移除「${name}」的代理綁定？`)) return;
    try {
      await api.agents.deleteBinding(binding.id);
      flash("已移除綁定");
      if (expandedId) await loadBindings(expandedId);
      await load();
    } catch (err) {
      flash(err instanceof Error ? err.message : "移除失敗");
    }
  };

  const cancelForm = () => {
    setShowForm(false);
    setEditingId(null);
    setForm({ ...EMPTY_FORM });
  };

  return (
    <>
      <Card
        title="代理管理"
        description="管理代理線設定、歡迎訊息與自動回覆"
        action={
          <div className="flex items-center gap-2">
            <button
              type="button"
              className={`${BTN_SECONDARY} gap-1.5`}
              onClick={() => void load()}
              disabled={loading}
            >
              <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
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
              <Plus size={14} />
              <span>新增代理</span>
            </button>
          </div>
        }
      >
        {showForm && (
          <div className="mb-4 space-y-3 rounded-xl border border-slate-200 bg-white/80 p-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-800">
                {editingId ? "編輯代理" : "新增代理"}
              </h3>
              <button
                type="button"
                onClick={cancelForm}
                className="text-slate-400 hover:text-slate-600"
              >
                <X size={16} />
              </button>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-slate-600">
                  代理編號
                </span>
                <input
                  className={INPUT_CLASS}
                  value={form.agent_code}
                  onChange={(e) =>
                    setForm({ ...form, agent_code: e.target.value })
                  }
                  placeholder="例如: A001"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-medium text-slate-600">
                  代理名稱
                </span>
                <input
                  className={INPUT_CLASS}
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="例如: 王代理"
                />
              </label>
            </div>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-600">
                歡迎訊息
              </span>
              <textarea
                className={`${INPUT_CLASS} min-h-[72px] resize-y py-2`}
                value={form.welcome_message}
                onChange={(e) =>
                  setForm({ ...form, welcome_message: e.target.value })
                }
                placeholder="用戶輸入代理編號後顯示的歡迎訊息"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-600">
                「我想了解投注平台」自動回覆
              </span>
              <textarea
                className={`${INPUT_CLASS} min-h-[72px] resize-y py-2`}
                value={form.platform_inquiry_reply}
                onChange={(e) =>
                  setForm({ ...form, platform_inquiry_reply: e.target.value })
                }
                placeholder="用戶傳送「我想了解投注平台」時的自動回覆內容"
              />
            </label>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                className={BTN_SECONDARY}
                onClick={cancelForm}
              >
                取消
              </button>
              <button
                type="button"
                className={BTN_PRIMARY}
                onClick={() => void handleSave()}
                disabled={saving}
              >
                {saving ? "儲存中..." : editingId ? "更新" : "新增"}
              </button>
            </div>
          </div>
        )}

        {loading && agents.length === 0 ? (
          <p className="py-8 text-center text-sm text-slate-400">載入中...</p>
        ) : agents.length === 0 ? (
          <p className="py-8 text-center text-sm text-slate-400">尚無代理</p>
        ) : (
          <div className="space-y-3">
            {agents.map((agent) => (
              <div
                key={agent.id}
                className="rounded-xl border border-slate-200 bg-white/70 transition hover:border-slate-300"
              >
                <div className="flex items-center gap-3 border-b border-slate-100 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-semibold text-slate-800">
                        {agent.agent_code}
                      </span>
                      {agent.name && (
                        <span className="text-sm text-slate-500">
                          {agent.name}
                        </span>
                      )}
                      <Badge variant={agent.is_active ? "green" : "red"}>
                        {agent.is_active ? "啟用" : "停用"}
                      </Badge>
                    </div>
                  </div>

                  <div className="flex items-center gap-3">
                    <div className="flex items-center gap-4 text-center">
                      <div>
                        <p className="text-lg font-semibold leading-none text-slate-800">
                          {agent.codes_count}
                        </p>
                        <p className="mt-0.5 text-[10px] text-slate-400">
                          授權碼
                        </p>
                      </div>
                      <div>
                        <p className="text-lg font-semibold leading-none text-slate-800">
                          {agent.subscriptions_count}
                        </p>
                        <p className="mt-0.5 text-[10px] text-slate-400">
                          會員
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 border-l border-slate-100 pl-3">
                      <button
                        type="button"
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                        onClick={() => void handleExpand(agent.id)}
                        title="展開詳情"
                      >
                        {expandedId === agent.id ? (
                          <ChevronUp size={15} />
                        ) : (
                          <ChevronDown size={15} />
                        )}
                      </button>
                      <button
                        type="button"
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                        onClick={() => handleEdit(agent)}
                        title="編輯"
                      >
                        <Pencil size={15} />
                      </button>
                      <button
                        type="button"
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                        onClick={() => void handleToggle(agent)}
                        title={agent.is_active ? "停用" : "啟用"}
                      >
                        {agent.is_active ? (
                          <PowerOff size={15} />
                        ) : (
                          <Power size={15} />
                        )}
                      </button>
                      <button
                        type="button"
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-500"
                        onClick={() => void handleDelete(agent)}
                        title="刪除"
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>
                </div>

                <div className="grid gap-2 px-4 py-3 sm:grid-cols-2">
                  <CopyableBlock
                    label="代理編號（給用戶輸入）"
                    content={buildAgentBindingMessage(agent.agent_code)}
                    copiedKey={`bind-${agent.id}`}
                    currentCopied={copied}
                    onCopy={handleCopy}
                  />
                  <CopyableBlock
                    label="完整綁定教學"
                    content={buildFullOnboardingMessage(agent)}
                    copiedKey={`onboard-${agent.id}`}
                    currentCopied={copied}
                    onCopy={handleCopy}
                  />
                </div>

                {expandedId === agent.id && (
                  <div className="border-t border-slate-100">
                    <div className="grid gap-2 px-4 py-3 sm:grid-cols-2">
                      <CopyableBlock
                        label="歡迎訊息"
                        content={agent.welcome_message || "（未設定）"}
                        copiedKey={`welcome-${agent.id}`}
                        currentCopied={copied}
                        onCopy={handleCopy}
                        disabled={!agent.welcome_message}
                      />
                      <CopyableBlock
                        label="投注平台自動回覆"
                        content={agent.platform_inquiry_reply || "（未設定）"}
                        copiedKey={`inquiry-${agent.id}`}
                        currentCopied={copied}
                        onCopy={handleCopy}
                        disabled={!agent.platform_inquiry_reply}
                      />
                    </div>

                    <div className="border-t border-slate-100 px-4 py-3">
                      <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-slate-400">
                        綁定用戶
                      </p>
                      {loadingBindings ? (
                        <p className="py-2 text-xs text-slate-400">載入中...</p>
                      ) : bindings.length === 0 ? (
                        <p className="py-2 text-xs text-slate-400">
                          尚無綁定用戶
                        </p>
                      ) : (
                        <div className="space-y-1.5">
                          {bindings.map((b) => (
                            <div
                              key={b.id}
                              className="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50/60 px-3 py-2"
                            >
                              <div className="min-w-0">
                                <p className="text-sm font-medium text-slate-700">
                                  {b.line_display_name || "未命名"}
                                </p>
                                <p className="text-[11px] text-slate-400">
                                  {b.line_user_id.startsWith("telegram:")
                                    ? "Telegram"
                                    : "LINE"}{" "}
                                  · {b.line_user_id.slice(0, 18)}...
                                </p>
                              </div>
                              <button
                                type="button"
                                className="rounded-lg px-2.5 py-1 text-[11px] font-medium text-rose-500 transition hover:bg-rose-50"
                                onClick={() => void handleUnbind(b)}
                              >
                                移除
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>
      <Toast message={toast} />
    </>
  );
}
