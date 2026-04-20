"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { apiFetch, ApiError } from "@/app/lib/api";
import type {
  AgentLine,
  CursorList,
  Service,
  ServiceAdminAuthScheme,
  ServiceAdminGrantView,
  ServiceType,
  SSOMode,
} from "@/app/lib/types";
import { isSafeExternalURL } from "@/app/lib/url-safety";
import { usePlatformAuth } from "../../components/AuthContext";

// Service catalog management — list + create + edit + disable.

const SERVICE_TYPES: { value: ServiceType; label: string }[] = [
  { value: "analysis", label: "分析" },
  { value: "prediction", label: "預測" },
  { value: "data", label: "資料" },
  { value: "other", label: "其他" },
];

// Upstream admin-token delivery scheme. bearer = standard Authorization header
// (bailine); internal_token = custom X-Internal-Token header (sportbot).
const AUTH_SCHEMES: { value: ServiceAdminAuthScheme; label: string }[] = [
  { value: "bearer", label: "Authorization: Bearer" },
  { value: "internal_token", label: "X-Internal-Token" },
];

function serviceTypeLabel(t: ServiceType): string {
  return SERVICE_TYPES.find((x) => x.value === t)?.label ?? t;
}

// ssoModeNeedsSecret mirrors the backend helper: query_token and internal_jwt
// sign JWTs with a per-service secret; public and signed_url don't.
function ssoModeNeedsSecret(mode: SSOMode): boolean {
  return mode === "query_token" || mode === "internal_jwt";
}

// maskSecret renders a long hex secret as a short placeholder so the operator
// can eyeball which service it belongs to without exposing the full value.
function maskSecret(secret: string): string {
  if (!secret) return "—";
  if (secret.length <= 4) return "•".repeat(secret.length);
  return "••••••••…" + secret.slice(-4);
}

export default function ServicesPage() {
  const { token, isAuthed } = usePlatformAuth();
  // After the cookie-session migration `token` is null when the admin was
  // restored from an HttpOnly cookie on refresh; gate on `isAuthed` instead.
  const [services, setServices] = useState<Service[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [query, setQuery] = useState("");
  const [enabledFilter, setEnabledFilter] = useState<"all" | "true" | "false">("all");

  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Service | null>(null);
  const [managingGrants, setManagingGrants] = useState<Service | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  // After a successful create, if the new service uses a JWT-signing SSO mode
  // we pop this modal so the operator can copy the freshly-minted secret and
  // hand it to the downstream service's developer.
  const [secretHandoff, setSecretHandoff] = useState<Service | null>(null);

  const fetchServices = useCallback(async () => {
    if (!isAuthed) return;
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (query.trim()) params.set("q", query.trim());
      if (enabledFilter !== "all") params.set("enabled", enabledFilter);
      params.set("limit", "100");
      const res = await apiFetch<CursorList<Service>>(
        `/api/v1/admin/services?${params.toString()}`,
        { token },
      );
      setServices(res.data ?? []);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "載入服務清單失敗");
    } finally {
      setLoading(false);
    }
  }, [isAuthed, token, query, enabledFilter]);

  useEffect(() => {
    if (!isAuthed) return;
    void fetchServices();
  }, [isAuthed, fetchServices]);

  const handleDisable = async (svc: Service) => {
    if (!isAuthed) return;
    if (!confirm(`確定要停用服務 ${svc.code} 嗎？`)) return;
    setBusyId(svc.id);
    try {
      await apiFetch<Service>(`/api/v1/admin/services/${svc.id}/disable`, {
        method: "POST",
        token,
      });
      await fetchServices();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "停用失敗");
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (svc: Service) => {
    if (!isAuthed) return;
    if (!confirm(`此操作將刪除服務「${svc.name}」，確定嗎？`)) return;
    setBusyId(svc.id);
    try {
      await apiFetch<void>(`/api/v1/admin/services/${svc.id}`, {
        method: "DELETE",
        token,
      });
      await fetchServices();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "刪除失敗");
    } finally {
      setBusyId(null);
    }
  };

  const handleRegenerateSecret = async (svc: Service) => {
    if (!isAuthed) return;
    if (
      !confirm(
        "重新產生後下游服務必須同步更新 WIN369_SSO_SECRET 並重新部署，否則登入會失效。確定嗎？",
      )
    ) {
      return;
    }
    setBusyId(svc.id);
    try {
      const updated = await apiFetch<Service>(
        `/api/v1/admin/services/${svc.id}/regenerate-sso-secret`,
        { method: "POST", token },
      );
      // Reflect the new secret locally, then pop the hand-off modal so the
      // operator can copy it before it turns back into a masked view.
      setServices((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
      setSecretHandoff(updated);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "重新產生 SSO 密鑰失敗");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-zinc-900 sm:text-2xl">服務目錄</h1>
          <p className="mt-1 text-xs text-zinc-600 sm:text-sm">啟用後才會納入代理線可授權清單</p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <input
            type="search"
            placeholder="搜尋 code / 名稱"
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
            + 新增服務
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center rounded-lg border border-zinc-200 bg-white p-12 text-sm text-zinc-500">
          <span className="mr-3 inline-block h-4 w-4 animate-spin rounded-full border-2 border-zinc-300 border-t-zinc-900" />
          載入中...
        </div>
      ) : services.length === 0 ? (
        <div className="flex items-center justify-center rounded-lg border border-zinc-200 bg-white p-12 text-sm text-zinc-500">
          沒有符合條件的服務
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3">
          {services.map((svc) => (
            <article
              key={svc.id}
              className="flex flex-col rounded-lg border border-zinc-200 bg-white"
            >
              <div className="flex items-start justify-between p-4 pb-3 sm:p-6 sm:pb-4">
                <div className="grid size-10 place-items-center rounded-md bg-zinc-100 font-mono text-xs font-semibold text-zinc-700">
                  {svc.code.slice(0, 3).toUpperCase()}
                </div>
                <div className="flex items-center gap-1.5">
                  {svc.maintenance ? (
                    <span className="inline-flex items-center gap-1.5 h-5 px-2 rounded-md bg-orange-50 text-orange-700 text-xs font-medium">
                      <span className="h-1.5 w-1.5 rounded-full bg-orange-500" />
                      維護中
                    </span>
                  ) : svc.enabled ? (
                    <span className="inline-flex items-center gap-1.5 h-5 px-2 rounded-md bg-emerald-50 text-emerald-700 text-xs font-medium">
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-600" />
                      啟用中
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 h-5 px-2 rounded-md bg-zinc-100 text-zinc-700 text-xs font-medium">
                      <span className="h-1.5 w-1.5 rounded-full bg-zinc-400" />
                      已停用
                    </span>
                  )}
                </div>
              </div>

              <div className="px-4 sm:px-6">
                <h3 className="text-base font-semibold text-zinc-900">{svc.name}</h3>
                <div className="mt-0.5 font-mono text-xs text-zinc-500">{svc.code}</div>
                {svc.description && (
                  <p className="mt-2 text-xs text-zinc-600 line-clamp-2">{svc.description}</p>
                )}
              </div>

              <div className="flex flex-wrap gap-1.5 px-4 pt-3 sm:px-6">
                <span className="inline-flex items-center h-5 px-2 rounded-md bg-zinc-100 text-zinc-700 text-xs font-medium">
                  {serviceTypeLabel(svc.service_type)}
                </span>
                <span className="inline-flex items-center h-5 px-2 rounded-md border border-zinc-200 bg-white font-mono text-xs font-medium text-zinc-700">
                  JWT SSO
                </span>
              </div>

              {ssoModeNeedsSecret(svc.sso_mode) && (
                <div className="mx-4 mt-3 rounded-md border border-zinc-200 bg-zinc-50 p-2.5 sm:mx-6">
                  <SSOSecretRow
                    svc={svc}
                    busy={busyId === svc.id}
                    onRegenerate={() => handleRegenerateSecret(svc)}
                  />
                </div>
              )}

              {svc.has_agent_admin && (
                <div className="mx-4 mt-3 rounded-md border border-indigo-200 bg-indigo-50 px-2.5 py-2 sm:mx-6">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-indigo-900">
                        代理後台 · {svc.agent_admin_auth_scheme === "internal_token" ? "X-Internal-Token" : "Bearer"}
                      </div>
                      <div className="mt-0.5 truncate font-mono text-[11px] text-indigo-700">
                        {svc.agent_admin_base_url ?? "—"}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setManagingGrants(svc)}
                      disabled={busyId === svc.id}
                      className="shrink-0 inline-flex items-center h-7 px-2.5 rounded-md bg-white border border-indigo-300 text-xs font-medium text-indigo-700 hover:bg-indigo-100 transition-colors disabled:opacity-50"
                    >
                      管理授權
                    </button>
                  </div>
                </div>
              )}

              <div className="mt-6 flex flex-col gap-2 border-t border-zinc-200 px-4 py-3 text-xs text-zinc-500 sm:flex-row sm:items-center sm:justify-between sm:px-6">
                <span>排序 · {svc.sort_order}</span>
                <div className="flex flex-wrap gap-1">
                  <button
                    type="button"
                    onClick={() => setEditing(svc)}
                    disabled={busyId === svc.id}
                    className="inline-flex flex-1 items-center justify-center h-9 px-3 rounded-md text-sm font-medium text-zinc-700 hover:bg-zinc-100 transition-colors disabled:opacity-50 sm:flex-none sm:h-8"
                  >
                    編輯
                  </button>
                  {svc.enabled && (
                    <button
                      type="button"
                      onClick={() => handleDisable(svc)}
                      disabled={busyId === svc.id}
                      className="inline-flex flex-1 items-center justify-center h-9 px-3 rounded-md text-sm font-medium text-amber-700 hover:bg-amber-50 transition-colors disabled:opacity-50 sm:flex-none sm:h-8"
                    >
                      {busyId === svc.id ? "處理中..." : "停用"}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleDelete(svc)}
                    disabled={busyId === svc.id}
                    className="inline-flex flex-1 items-center justify-center h-9 px-3 rounded-md text-sm font-medium text-red-700 hover:bg-red-50 transition-colors disabled:opacity-50 sm:flex-none sm:h-8"
                  >
                    {busyId === svc.id ? "處理中..." : "刪除"}
                  </button>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}

      {creating && (
        <CreateServiceModal
          onClose={() => setCreating(false)}
          onCreated={(newSvc) => {
            setCreating(false);
            // If the freshly-created service has a secret to hand off, show
            // the copy modal before refreshing so the secret is guaranteed
            // visible once (we also refresh the list in the background).
            if (newSvc && ssoModeNeedsSecret(newSvc.sso_mode) && newSvc.sso_secret) {
              setSecretHandoff(newSvc);
            }
            void fetchServices();
          }}
        />
      )}
      {editing && (
        <EditServiceModal
          service={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void fetchServices();
          }}
          onRegenerate={handleRegenerateSecret}
          busy={busyId === editing.id}
        />
      )}
      {secretHandoff && (
        <SSOSecretHandoffModal
          service={secretHandoff}
          onClose={() => setSecretHandoff(null)}
        />
      )}
      {managingGrants && (
        <ServiceAdminGrantsModal
          service={managingGrants}
          onClose={() => setManagingGrants(null)}
        />
      )}
    </div>
  );
}

// SSOSecretRow renders the compact mask / show / copy / regenerate control
// used in both the service card and the edit modal.
function SSOSecretRow({
  svc,
  busy,
  onRegenerate,
}: {
  svc: Service;
  busy: boolean;
  onRegenerate: () => void;
}) {
  const [revealed, setRevealed] = useState(false);
  const [copied, setCopied] = useState(false);
  const [promptCopied, setPromptCopied] = useState(false);

  const secret = svc.sso_secret ?? "";
  const hasSecret = secret.length > 0;

  const copy = async () => {
    if (!hasSecret) return;
    try {
      await navigator.clipboard.writeText(secret);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard can fail in insecure contexts; fall back to selecting via
      // prompt so the operator still has a way out.
      window.prompt("請手動複製此 SSO 密鑰：", secret);
    }
  };

  const copyPrompt = async () => {
    if (!hasSecret) return;
    const text = buildIntegrationPrompt(svc);
    try {
      await navigator.clipboard.writeText(text);
      setPromptCopied(true);
      setTimeout(() => setPromptCopied(false), 1500);
    } catch {
      window.prompt("請手動複製此對接 prompt：", text);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-xs font-medium text-zinc-700">🔑 SSO 密鑰</span>
      <code className="flex-1 min-w-0 truncate rounded border border-zinc-200 bg-white px-2 py-1 font-mono text-[11px] text-zinc-700">
        {hasSecret ? (revealed ? secret : maskSecret(secret)) : "（尚未產生）"}
      </code>
      {hasSecret && (
        <button
          type="button"
          onClick={() => setRevealed((v) => !v)}
          disabled={busy}
          className="inline-flex items-center h-7 px-2 rounded-md text-xs font-medium text-zinc-700 hover:bg-zinc-100 transition-colors disabled:opacity-50"
        >
          {revealed ? "隱藏" : "顯示"}
        </button>
      )}
      {hasSecret && (
        <button
          type="button"
          onClick={copy}
          disabled={busy}
          className="inline-flex items-center h-7 px-2 rounded-md text-xs font-medium text-zinc-700 hover:bg-zinc-100 transition-colors disabled:opacity-50"
        >
          {copied ? "已複製" : "複製"}
        </button>
      )}
      {hasSecret && (
        <button
          type="button"
          onClick={copyPrompt}
          disabled={busy}
          className="inline-flex items-center h-7 px-2 rounded-md text-xs font-medium text-zinc-700 hover:bg-zinc-100 transition-colors disabled:opacity-50"
        >
          {promptCopied ? "已複製" : "複製 prompt"}
        </button>
      )}
      <button
        type="button"
        onClick={onRegenerate}
        disabled={busy}
        className="inline-flex items-center h-7 px-2 rounded-md text-xs font-medium text-amber-700 hover:bg-amber-50 transition-colors disabled:opacity-50"
      >
        {busy ? "處理中..." : "重新產生"}
      </button>
    </div>
  );
}

// SSOSecretHandoffModal is the "please copy this before it disappears" modal
// shown right after a create or regenerate. The secret is displayed in full
// and the operator must click the 我已保存 button to dismiss.
function buildIntegrationPrompt(service: Service): string {
  return `請幫我為以下服務實作 Win369 單點登入（SSO）對接。

## 背景
使用者從 Win369 平台點擊本服務時會被導到：
  ${service.launch_url}?t={jwt}

收到 request 時驗證 JWT，成功就建立 session；失敗回 401。

## JWT 細節
- 演算法：HS256
- 共用密鑰（放環境變數 WIN369_SSO_SECRET）：
  ${service.sso_secret}
- 有效期：5 分鐘

## Payload 結構
\`\`\`json
{
  "kind": "sso",
  "uid": "使用者 UUID",
  "lid": "LINE User ID",
  "svc": "服務 ID (UUID)",
  "name": "顯示名稱（LINE 暱稱）",
  "picture": "頭像 URL（可能為空字串）",
  "agent_code": "代理線代碼",
  "agent_line_name": "代理線名稱",
  "entitled": true,
  "sub": "= uid",
  "aud": ["${service.code}"],
  "iat": 1700000000,
  "exp": 1700000300
}
\`\`\`

## 必要驗證
1. 從 query \`t\` 解析 JWT
2. HS256 + 密鑰驗章（失敗 → 401）
3. \`exp > now()\`（過期 → 401）
4. \`aud\` 包含 \`"${service.code}"\`（不符 → 401）
5. \`entitled === true\`（不符 → 403）
6. 用 \`uid\` 查或建 session

> 授權保證：Win369 在簽發 JWT 前已檢查服務啟用、代理線授權、會員授權三層。
> 只要驗章通過且 \`aud\`/\`entitled\` 正確，就代表本次存取已獲授權，
> 不需要再呼叫 Win369 API 反查權限。因為 HS256 簽章 + 你持有的密鑰是
> 唯一知道的共用秘密，token 無法被竄改或偽造。

## 技術棧
[請補上你的技術棧，例如 Node.js/Express、Python/FastAPI、Go、PHP/Laravel]

請產出：
- 驗證 middleware 程式碼
- 錯誤處理
- session 建立範例`;
}

function SSOSecretHandoffModal({
  service,
  onClose,
}: {
  service: Service;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const [promptCopied, setPromptCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(service.sso_secret);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      window.prompt("請手動複製此 SSO 密鑰：", service.sso_secret);
    }
  };

  const copyPrompt = async () => {
    const text = buildIntegrationPrompt(service);
    try {
      await navigator.clipboard.writeText(text);
      setPromptCopied(true);
      setTimeout(() => setPromptCopied(false), 1500);
    } catch {
      window.prompt("請手動複製此對接 prompt：", text);
    }
  };

  return (
    <div role="dialog" aria-modal="true">
      <div className="fixed inset-0 z-40 bg-black/40 backdrop-blur-sm animate-fade-in" />
      <div className="fixed left-1/2 top-1/2 z-50 w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 rounded-lg border border-zinc-200 bg-white shadow-lg animate-scale-in">
        <div className="border-b border-zinc-200 px-6 py-4">
          <h3 className="text-base font-semibold text-zinc-900">SSO 密鑰已建立</h3>
          <p className="mt-0.5 text-xs text-zinc-500">
            請複製後交給下游服務開發者，之後僅能顯示遮罩或重新產生
          </p>
        </div>
        <div className="space-y-4 p-6">
          <div>
            <div className="text-xs font-medium text-zinc-700">服務</div>
            <div className="mt-1 text-sm text-zinc-900">
              {service.name}
              <span className="ml-2 font-mono text-xs text-zinc-500">{service.code}</span>
            </div>
          </div>
          <div>
            <div className="text-xs font-medium text-zinc-700">SSO 密鑰</div>
            <code className="mt-1 block break-all rounded-md border border-zinc-200 bg-zinc-50 p-3 font-mono text-xs text-zinc-900">
              {service.sso_secret}
            </code>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={copy}
              className="inline-flex items-center justify-center gap-2 h-10 rounded-md bg-zinc-900 text-white text-sm font-medium hover:bg-zinc-800 transition-colors"
            >
              {copied ? "已複製" : "複製密鑰"}
            </button>
            <button
              type="button"
              onClick={copyPrompt}
              className="inline-flex items-center justify-center gap-2 h-10 rounded-md border border-zinc-300 bg-white text-zinc-900 text-sm font-medium hover:bg-zinc-50 transition-colors"
            >
              {promptCopied ? "已複製" : "複製對接 prompt"}
            </button>
          </div>
          <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            下游服務應將此值存為 <code className="font-mono">WIN369_SSO_SECRET</code>{" "}
            並重新部署；重新產生後舊密鑰立即失效。對接 prompt 可直接貼給 AI 助手協助產生驗證 code。
          </div>
        </div>
        <div className="flex justify-end border-t border-zinc-200 px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center justify-center gap-2 h-9 px-4 rounded-md bg-zinc-900 text-white text-sm font-medium hover:bg-zinc-800 transition-colors"
          >
            我已保存
          </button>
        </div>
      </div>
    </div>
  );
}

type ServiceFormState = {
  code: string;
  name: string;
  description: string;
  service_type: ServiceType;
  sso_mode: SSOMode;
  launch_url: string;
  icon_url: string;
  enabled: boolean;
  maintenance: boolean;
  sort_order: string;
  // Admin-proxy (optional). When has_agent_admin is on, agent_admin_base_url
  // is required. agent_admin_auth_token is NEVER round-tripped from GET —
  // the backend only exposes a "set / not set" indicator. We treat an empty
  // token-input as "no change" on PATCH so an operator editing other fields
  // doesn't accidentally clear the stored token.
  has_agent_admin: boolean;
  agent_admin_base_url: string;
  agent_admin_auth_token: string;
  agent_admin_auth_token_set: boolean;
  agent_admin_auth_scheme: ServiceAdminAuthScheme;
};

function CreateServiceModal({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (created: Service) => void;
}) {
  const { token, isAuthed } = usePlatformAuth();
  const [form, setForm] = useState<ServiceFormState>({
    code: "",
    name: "",
    description: "",
    service_type: "analysis",
    sso_mode: "internal_jwt",
    launch_url: "",
    icon_url: "",
    enabled: true,
    maintenance: false,
    sort_order: "0",
    has_agent_admin: false,
    agent_admin_base_url: "",
    agent_admin_auth_token: "",
    agent_admin_auth_token_set: false,
    agent_admin_auth_scheme: "bearer",
  });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!isAuthed) return;
    if (!form.code.trim() || !form.name.trim() || !form.launch_url.trim()) {
      setError("代碼、名稱與啟動 URL 為必填");
      return;
    }
    // Guard against pasting a javascript:/data: URL by accident (or worse).
    // The LIFF client will also re-check before navigation, but failing here
    // means the bad URL never reaches the DB.
    if (!isSafeExternalURL(form.launch_url.trim())) {
      setError("啟動 URL 必須是 http(s) 開頭的有效網址");
      return;
    }
    const iconTrimmed = form.icon_url.trim();
    if (iconTrimmed && !isSafeExternalURL(iconTrimmed)) {
      setError("圖示 URL 必須是 http(s) 開頭的有效網址");
      return;
    }
    if (form.has_agent_admin) {
      if (!form.agent_admin_base_url.trim()) {
        setError("啟用代理後台時，base URL 為必填");
        return;
      }
      if (!isSafeExternalURL(form.agent_admin_base_url.trim())) {
        setError("代理後台 base URL 必須是 http(s) 開頭的有效網址");
        return;
      }
    }
    const sortOrderNum = Number.parseInt(form.sort_order, 10);
    if (!Number.isFinite(sortOrderNum)) {
      setError("排序必須為整數");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      type CreateBody = {
        code: string;
        name: string;
        description?: string;
        service_type: ServiceType;
        sso_mode: SSOMode;
        launch_url: string;
        icon_url?: string;
        enabled: boolean;
        maintenance: boolean;
        sort_order: number;
        has_agent_admin?: boolean;
        agent_admin_base_url?: string;
        agent_admin_auth_token?: string;
        agent_admin_auth_scheme?: ServiceAdminAuthScheme;
      };
      const body: CreateBody = {
        code: form.code.trim(),
        name: form.name.trim(),
        description: form.description.trim() || undefined,
        service_type: form.service_type,
        sso_mode: form.sso_mode,
        launch_url: form.launch_url.trim(),
        icon_url: form.icon_url.trim() || undefined,
        enabled: form.enabled,
        maintenance: form.maintenance,
        sort_order: sortOrderNum,
      };
      if (form.has_agent_admin) {
        body.has_agent_admin = true;
        body.agent_admin_base_url = form.agent_admin_base_url.trim();
        // Empty string is legitimate ("upstream doesn't require auth"). Only
        // omit the field when the operator left it blank AND also didn't opt
        // into the admin-proxy; since we're inside this branch, always send.
        body.agent_admin_auth_token = form.agent_admin_auth_token;
        body.agent_admin_auth_scheme = form.agent_admin_auth_scheme;
      }
      const created = await apiFetch<Service>("/api/v1/admin/services", {
        method: "POST",
        token,
        body,
      });
      onCreated(created);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "建立失敗");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ServiceFormModal
      title="新增服務"
      subtitle="建立後 code 無法修改"
      form={form}
      setForm={setForm}
      onClose={onClose}
      onSubmit={submit}
      submitting={submitting}
      error={error}
      submitLabel="建立"
      codeDisabled={false}
    />
  );
}

function EditServiceModal({
  service,
  onClose,
  onSaved,
  onRegenerate,
  busy,
}: {
  service: Service;
  onClose: () => void;
  onSaved: () => void;
  onRegenerate: (svc: Service) => void;
  busy: boolean;
}) {
  const { token, isAuthed } = usePlatformAuth();
  const [form, setForm] = useState<ServiceFormState>({
    code: service.code,
    name: service.name,
    description: service.description ?? "",
    service_type: service.service_type,
    sso_mode: service.sso_mode,
    launch_url: service.launch_url,
    icon_url: service.icon_url ?? "",
    enabled: service.enabled,
    maintenance: service.maintenance,
    sort_order: String(service.sort_order),
    has_agent_admin: service.has_agent_admin,
    agent_admin_base_url: service.agent_admin_base_url ?? "",
    // Never populated from the server — it's a secret. Operator must re-enter
    // if they want to change it.
    agent_admin_auth_token: "",
    agent_admin_auth_token_set: service.agent_admin_auth_token_set,
    agent_admin_auth_scheme: service.agent_admin_auth_scheme,
  });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!isAuthed) return;
    if (!form.name.trim() || !form.launch_url.trim()) {
      setError("名稱與啟動 URL 為必填");
      return;
    }
    if (!isSafeExternalURL(form.launch_url.trim())) {
      setError("啟動 URL 必須是 http(s) 開頭的有效網址");
      return;
    }
    const iconTrimmed = form.icon_url.trim();
    if (iconTrimmed && !isSafeExternalURL(iconTrimmed)) {
      setError("圖示 URL 必須是 http(s) 開頭的有效網址");
      return;
    }
    if (form.has_agent_admin) {
      if (!form.agent_admin_base_url.trim()) {
        setError("啟用代理後台時，base URL 為必填");
        return;
      }
      if (!isSafeExternalURL(form.agent_admin_base_url.trim())) {
        setError("代理後台 base URL 必須是 http(s) 開頭的有效網址");
        return;
      }
    }
    const sortOrderNum = Number.parseInt(form.sort_order, 10);
    if (!Number.isFinite(sortOrderNum)) {
      setError("排序必須為整數");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      type PatchBody = {
        name: string;
        description: string | null;
        service_type: ServiceType;
        sso_mode: SSOMode;
        launch_url: string;
        icon_url: string | null;
        enabled: boolean;
        maintenance: boolean;
        sort_order: number;
        has_agent_admin?: boolean;
        agent_admin_base_url?: string;
        agent_admin_auth_token?: string;
        agent_admin_auth_scheme?: ServiceAdminAuthScheme;
      };
      const body: PatchBody = {
        name: form.name.trim(),
        description: form.description.trim() || null,
        service_type: form.service_type,
        sso_mode: form.sso_mode,
        launch_url: form.launch_url.trim(),
        icon_url: form.icon_url.trim() || null,
        enabled: form.enabled,
        maintenance: form.maintenance,
        sort_order: sortOrderNum,
      };
      // Only send the proxy fields when the toggle changed or has_agent_admin
      // is on. Sending has_agent_admin=false unnecessarily still works, but
      // restricting the diff keeps audit rows cleaner.
      if (form.has_agent_admin !== service.has_agent_admin) {
        body.has_agent_admin = form.has_agent_admin;
      }
      if (form.has_agent_admin) {
        // Base URL is always sent when the toggle is on — safer than comparing
        // strings, since the operator may have trimmed whitespace.
        body.agent_admin_base_url = form.agent_admin_base_url.trim();
        // Only send the token if the operator actually typed something.
        // Leaving it blank preserves the existing stored value (backend uses
        // COALESCE(nullable, existing)).
        if (form.agent_admin_auth_token !== "") {
          body.agent_admin_auth_token = form.agent_admin_auth_token;
        }
        if (form.agent_admin_auth_scheme !== service.agent_admin_auth_scheme) {
          body.agent_admin_auth_scheme = form.agent_admin_auth_scheme;
        }
      }
      await apiFetch<Service>(`/api/v1/admin/services/${service.id}`, {
        method: "PATCH",
        token,
        body,
      });
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "儲存失敗");
    } finally {
      setSubmitting(false);
    }
  };

  // Build a read-only SSO secret row for modes that need one. We surface it
  // inside the edit modal so the operator can copy / rotate without leaving
  // the form, but the secret itself is not editable via the form submit.
  const secretRow = ssoModeNeedsSecret(service.sso_mode) ? (
    <div className="rounded-md border border-zinc-200 bg-zinc-50 p-2.5">
      <SSOSecretRow svc={service} busy={busy} onRegenerate={() => onRegenerate(service)} />
    </div>
  ) : null;

  return (
    <ServiceFormModal
      title="編輯服務"
      subtitle="代碼無法修改"
      form={form}
      setForm={setForm}
      onClose={onClose}
      onSubmit={submit}
      submitting={submitting}
      error={error}
      submitLabel="儲存"
      codeDisabled={true}
      extraContent={secretRow}
    />
  );
}

function ServiceFormModal({
  title,
  subtitle,
  form,
  setForm,
  onClose,
  onSubmit,
  submitting,
  error,
  submitLabel,
  codeDisabled,
  extraContent,
}: {
  title: string;
  subtitle: string;
  form: ServiceFormState;
  setForm: (updater: (prev: ServiceFormState) => ServiceFormState) => void;
  onClose: () => void;
  onSubmit: (e: React.FormEvent<HTMLFormElement>) => void;
  submitting: boolean;
  error: string | null;
  submitLabel: string;
  codeDisabled: boolean;
  extraContent?: React.ReactNode;
}) {
  const { isAuthed } = usePlatformAuth();
  const update = <K extends keyof ServiceFormState>(key: K, value: ServiceFormState[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const handleIconFile = async (file: File) => {
    if (!isAuthed) return;
    // Client-side guard — the server re-validates magic bytes, but failing
    // fast here avoids a round trip for obviously-wrong files.
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
      setUploadError("僅支援 PNG / JPEG / WebP");
      return;
    }
    if (file.size > 1 << 20) {
      setUploadError("檔案過大（上限 1 MiB）");
      return;
    }
    setUploading(true);
    setUploadError(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      // Cookie session carries auth; `credentials: "include"` is required
      // because this endpoint is called cross-origin during local dev when
      // NEXT_PUBLIC_API_BASE_URL points at a different origin.
      const res = await fetch("/api/v1/admin/uploads/image", {
        method: "POST",
        credentials: "include",
        body: fd,
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        const msg =
          (json && typeof json === "object" && "error" in json
            ? (json as { error?: { message?: string } }).error?.message
            : null) || `上傳失敗（${res.status}）`;
        setUploadError(msg);
        return;
      }
      if (json && typeof json.url === "string") {
        update("icon_url", json.url);
      }
    } catch {
      setUploadError("上傳失敗，請重試");
    } finally {
      setUploading(false);
    }
  };

  return (
    <div role="dialog" aria-modal="true">
      <div
        className="fixed inset-0 z-40 bg-black/40 backdrop-blur-sm animate-fade-in"
        onClick={onClose}
      />
      <div className="fixed left-1/2 top-1/2 z-50 w-[calc(100%-2rem)] max-w-lg max-h-[90vh] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-lg border border-zinc-200 bg-white shadow-lg animate-scale-in">
        <div className="sticky top-0 flex items-start justify-between border-b border-zinc-200 bg-white px-6 py-4">
          <div>
            <h3 className="text-base font-semibold text-zinc-900">{title}</h3>
            <p className="mt-0.5 text-xs text-zinc-500">{subtitle}</p>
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

        <form className="space-y-4 p-6" onSubmit={onSubmit}>
          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-zinc-700">代碼 *</span>
            <input
              required
              disabled={codeDisabled}
              value={form.code}
              onChange={(e) => update("code", e.target.value)}
              className={
                codeDisabled
                  ? "h-9 w-full rounded-md border border-zinc-200 bg-zinc-50 px-3 font-mono text-sm text-zinc-500"
                  : "h-9 w-full rounded-md border border-zinc-300 bg-white px-3 font-mono text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent"
              }
              placeholder="SVC-ANLZ"
            />
          </label>

          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-zinc-700">名稱 *</span>
            <input
              required
              value={form.name}
              onChange={(e) => update("name", e.target.value)}
              className="h-9 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent"
            />
          </label>

          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-zinc-700">描述</span>
            <textarea
              value={form.description}
              onChange={(e) => update("description", e.target.value)}
              rows={2}
              className="w-full rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent"
            />
          </label>

          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-zinc-700">類型</span>
            <select
              value={form.service_type}
              onChange={(e) => update("service_type", e.target.value as ServiceType)}
              className="h-9 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent"
            >
              {SERVICE_TYPES.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>

          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-zinc-700">啟動 URL *</span>
            <input
              required
              type="url"
              value={form.launch_url}
              onChange={(e) => update("launch_url", e.target.value)}
              placeholder="https://..."
              className="h-9 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent"
            />
          </label>

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-xs font-medium text-zinc-700">圖示</span>
              <label
                className={
                  uploading
                    ? "inline-flex h-7 cursor-wait items-center rounded-md border border-zinc-300 bg-zinc-100 px-2.5 text-xs font-medium text-zinc-500"
                    : "inline-flex h-7 cursor-pointer items-center rounded-md border border-zinc-300 bg-white px-2.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
                }
              >
                {uploading ? "上傳中…" : "上傳圖片"}
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  disabled={uploading}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleIconFile(f);
                    e.target.value = "";
                  }}
                  className="hidden"
                />
              </label>
            </div>
            <div className="flex items-center gap-2">
              {form.icon_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={form.icon_url}
                  alt=""
                  className="h-9 w-9 shrink-0 rounded border border-zinc-200 object-cover bg-zinc-50"
                />
              ) : (
                <div className="h-9 w-9 shrink-0 rounded border border-dashed border-zinc-300 bg-zinc-50" />
              )}
              <input
                type="text"
                value={form.icon_url}
                onChange={(e) => update("icon_url", e.target.value)}
                placeholder="上傳後自動填入，或貼外部 URL"
                className="h-9 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent"
              />
            </div>
            {uploadError && (
              <p className="mt-1.5 text-xs text-red-600">{uploadError}</p>
            )}
            <p className="mt-1 text-[11px] text-zinc-500">PNG / JPEG / WebP，上限 1 MiB</p>
          </div>

          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-zinc-700">排序</span>
            <input
              type="number"
              value={form.sort_order}
              onChange={(e) => update("sort_order", e.target.value)}
              className="h-9 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent"
            />
          </label>

          <label className="flex items-center justify-between rounded-md border border-zinc-200 bg-white px-3 py-2.5">
            <span className="text-sm font-medium text-zinc-900">啟用狀態</span>
            <button
              type="button"
              onClick={() => update("enabled", !form.enabled)}
              className={
                form.enabled
                  ? "relative h-5 w-9 rounded-full bg-zinc-900 transition-colors"
                  : "relative h-5 w-9 rounded-full bg-zinc-200 transition-colors"
              }
              aria-pressed={form.enabled}
            >
              <span
                className={
                  form.enabled
                    ? "absolute left-[18px] top-0.5 h-4 w-4 rounded-full bg-white transition-all"
                    : "absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white transition-all"
                }
              />
            </button>
          </label>

          <label className="flex items-center justify-between rounded-md border border-zinc-200 bg-white px-3 py-2.5">
            <span className="text-sm font-medium text-zinc-900">維護中</span>
            <button
              type="button"
              onClick={() => update("maintenance", !form.maintenance)}
              className={
                form.maintenance
                  ? "relative h-5 w-9 rounded-full bg-orange-500 transition-colors"
                  : "relative h-5 w-9 rounded-full bg-zinc-200 transition-colors"
              }
              aria-pressed={form.maintenance}
            >
              <span
                className={
                  form.maintenance
                    ? "absolute left-[18px] top-0.5 h-4 w-4 rounded-full bg-white transition-all"
                    : "absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white transition-all"
                }
              />
            </button>
          </label>

          <label className="flex items-start justify-between gap-3 rounded-md border border-zinc-200 bg-white px-3 py-2.5">
            <div className="min-w-0 flex-1">
              <span className="block text-sm font-medium text-zinc-900">直接跳轉</span>
              <span className="mt-0.5 block text-xs text-zinc-500">
                啟動時不注入 token，直接打開 URL（LINE、外部連結適用）
              </span>
            </div>
            <button
              type="button"
              onClick={() =>
                update("sso_mode", form.sso_mode === "public" ? "internal_jwt" : "public")
              }
              className={
                form.sso_mode === "public"
                  ? "relative h-5 w-9 shrink-0 rounded-full bg-zinc-900 transition-colors"
                  : "relative h-5 w-9 shrink-0 rounded-full bg-zinc-200 transition-colors"
              }
              aria-pressed={form.sso_mode === "public"}
            >
              <span
                className={
                  form.sso_mode === "public"
                    ? "absolute left-[18px] top-0.5 h-4 w-4 rounded-full bg-white transition-all"
                    : "absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white transition-all"
                }
              />
            </button>
          </label>

          {/* Admin-proxy configuration. Checkbox acts as the gate — the base
             URL + token inputs only appear when it's on, and the base URL is
             required in that case (both client-side and server-side). */}
          <div className="rounded-md border border-zinc-200 bg-white">
            <label className="flex cursor-pointer items-start justify-between gap-3 px-3 py-2.5">
              <div className="min-w-0 flex-1">
                <span className="block text-sm font-medium text-zinc-900">有代理後台</span>
                <span className="mt-0.5 block text-xs text-zinc-500">
                  啟用後 super-admin 可把此服務授權給代理線的 admin 使用
                </span>
              </div>
              <input
                type="checkbox"
                checked={form.has_agent_admin}
                onChange={(e) => update("has_agent_admin", e.target.checked)}
                className="mt-0.5 h-4 w-4 shrink-0 rounded border-zinc-300 text-zinc-900 focus:ring-2 focus:ring-zinc-900"
              />
            </label>
            {form.has_agent_admin && (
              <div className="space-y-3 border-t border-zinc-200 px-3 py-3">
                <label className="block">
                  <span className="mb-1.5 block text-xs font-medium text-zinc-700">
                    代理後台 base URL *
                  </span>
                  <input
                    type="url"
                    value={form.agent_admin_base_url}
                    onChange={(e) => update("agent_admin_base_url", e.target.value)}
                    placeholder="https://sportbot-admin.example.com"
                    className="h-9 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent"
                  />
                </label>
                <label className="block">
                  <span className="mb-1.5 flex items-center justify-between text-xs font-medium text-zinc-700">
                    <span>ADMIN TOKEN</span>
                    {form.agent_admin_auth_token_set && form.agent_admin_auth_token === "" && (
                      <span className="text-[11px] font-normal text-zinc-500">
                        (已設定 · 留空保留)
                      </span>
                    )}
                  </span>
                  <input
                    type="password"
                    value={form.agent_admin_auth_token}
                    onChange={(e) => update("agent_admin_auth_token", e.target.value)}
                    placeholder="留空表 upstream 無需認證"
                    autoComplete="new-password"
                    className="h-9 w-full rounded-md border border-zinc-300 bg-white px-3 font-mono text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent"
                  />
                  <p className="mt-1 text-[11px] text-zinc-500">
                    用於 win369 代理呼叫 upstream admin API 的 token；不會回傳給前端
                  </p>
                </label>
                <label className="block">
                  <span className="mb-1.5 block text-xs font-medium text-zinc-700">
                    TOKEN 傳遞方式
                  </span>
                  <select
                    value={form.agent_admin_auth_scheme}
                    onChange={(e) =>
                      update(
                        "agent_admin_auth_scheme",
                        e.target.value as ServiceAdminAuthScheme,
                      )
                    }
                    className="h-9 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent"
                  >
                    {AUTH_SCHEMES.map((s) => (
                      <option key={s.value} value={s.value}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                  <p className="mt-1 text-[11px] text-zinc-500">
                    bailine 用 Authorization Bearer；sportbot 用 X-Internal-Token
                  </p>
                </label>
              </div>
            )}
          </div>

          {extraContent}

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
              {submitting ? "處理中..." : submitLabel}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ServiceAdminGrantsModal lists every agent_line that currently holds an
// admin-proxy grant for this service, plus a picker to add a new one.
// Deletion is per-row. We re-fetch after every mutation so optimistic UI
// can't desync from a concurrent edit elsewhere.
function ServiceAdminGrantsModal({
  service,
  onClose,
}: {
  service: Service;
  onClose: () => void;
}) {
  const { token, isAuthed } = usePlatformAuth();
  const [grants, setGrants] = useState<ServiceAdminGrantView[]>([]);
  const [lines, setLines] = useState<AgentLine[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pendingLineId, setPendingLineId] = useState<string | null>(null);
  const [pickerLineId, setPickerLineId] = useState<string>("");
  const [pickerNotes, setPickerNotes] = useState<string>("");
  const [granting, setGranting] = useState(false);

  const fetchAll = useCallback(async () => {
    if (!isAuthed) return;
    setLoading(true);
    setError(null);
    try {
      const [g, l] = await Promise.all([
        apiFetch<{ data: ServiceAdminGrantView[] }>(
          `/api/v1/admin/services/${service.id}/admin-grants`,
          { token },
        ),
        apiFetch<CursorList<AgentLine>>(
          "/api/v1/admin/agent-lines?limit=200",
          { token },
        ),
      ]);
      setGrants(g.data ?? []);
      setLines(l.data ?? []);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "載入授權資料失敗");
    } finally {
      setLoading(false);
    }
  }, [isAuthed, token, service.id]);

  useEffect(() => {
    void fetchAll();
  }, [fetchAll]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // Agent lines that aren't already granted — candidates for the add picker.
  const grantedLineIds = useMemo(
    () => new Set(grants.map((g) => g.agent_line_id)),
    [grants],
  );
  const candidateLines = useMemo(
    () => lines.filter((l) => !grantedLineIds.has(l.id)),
    [lines, grantedLineIds],
  );

  const handleAdd = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!isAuthed || !pickerLineId) return;
    setGranting(true);
    setError(null);
    try {
      await apiFetch(`/api/v1/admin/services/${service.id}/admin-grants`, {
        method: "POST",
        token,
        body: {
          agent_line_id: pickerLineId,
          notes: pickerNotes.trim() || undefined,
        },
      });
      setPickerLineId("");
      setPickerNotes("");
      await fetchAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "新增授權失敗");
    } finally {
      setGranting(false);
    }
  };

  const handleRemove = async (grant: ServiceAdminGrantView) => {
    if (!isAuthed) return;
    if (
      !confirm(
        `確定要移除代理線「${grant.agent_line_code} · ${grant.agent_line_name}」的管理授權嗎？`,
      )
    ) {
      return;
    }
    setPendingLineId(grant.agent_line_id);
    setError(null);
    try {
      await apiFetch(
        `/api/v1/admin/services/${service.id}/admin-grants/${grant.agent_line_id}`,
        { method: "DELETE", token },
      );
      await fetchAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "移除授權失敗");
    } finally {
      setPendingLineId(null);
    }
  };

  return (
    <div role="dialog" aria-modal="true">
      <div
        className="fixed inset-0 z-40 bg-black/40 backdrop-blur-sm animate-fade-in"
        onClick={onClose}
      />
      <div className="fixed left-1/2 top-1/2 z-50 w-[calc(100%-2rem)] max-w-lg max-h-[90vh] -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-lg border border-zinc-200 bg-white shadow-lg animate-scale-in flex flex-col">
        <div className="flex items-start justify-between gap-2 border-b border-zinc-200 px-6 py-4">
          <div className="min-w-0">
            <h3 className="text-base font-semibold text-zinc-900">管理授權</h3>
            <p className="mt-0.5 truncate text-xs text-zinc-500">
              {service.name}
              <span className="ml-2 font-mono text-[11px] text-zinc-400">
                {service.code}
              </span>
            </p>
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

        <div className="flex-1 overflow-y-auto px-6 py-4 space-y-5">
          {error && (
            <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {error}
            </div>
          )}

          <section>
            <div className="mb-2 flex items-center justify-between">
              <h4 className="text-sm font-semibold text-zinc-900">已授權代理線</h4>
              <span className="text-[11px] text-zinc-500">
                共 {grants.length} 條
              </span>
            </div>
            {loading ? (
              <div className="rounded-md border border-zinc-200 bg-zinc-50 px-3 py-6 text-center text-xs text-zinc-500">
                載入中...
              </div>
            ) : grants.length === 0 ? (
              <div className="rounded-md border border-dashed border-zinc-300 bg-zinc-50 px-3 py-6 text-center text-xs text-zinc-500">
                尚未授權任何代理線
              </div>
            ) : (
              <ul className="space-y-2">
                {grants.map((g) => {
                  const isPending = pendingLineId === g.agent_line_id;
                  return (
                    <li
                      key={g.id}
                      className="flex items-center justify-between gap-2 rounded-md border border-zinc-200 bg-white px-3 py-2.5"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="inline-flex h-5 items-center rounded-md bg-zinc-100 px-2 font-mono text-xs font-medium text-zinc-700">
                            {g.agent_line_code}
                          </span>
                          <span className="truncate text-sm font-medium text-zinc-900">
                            {g.agent_line_name}
                          </span>
                          {!g.agent_enabled && (
                            <span className="inline-flex items-center gap-1 h-5 px-1.5 rounded-md bg-zinc-100 text-zinc-500 text-[11px] font-medium">
                              代理停用
                            </span>
                          )}
                        </div>
                        {g.notes && (
                          <div className="mt-1 truncate text-[11px] text-zinc-500">
                            {g.notes}
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleRemove(g)}
                        disabled={isPending}
                        className="shrink-0 inline-flex items-center h-8 px-3 rounded-md text-xs font-medium text-red-700 hover:bg-red-50 transition-colors disabled:opacity-50"
                      >
                        {isPending ? "處理中..." : "移除"}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section>
            <h4 className="mb-2 text-sm font-semibold text-zinc-900">新增授權</h4>
            {candidateLines.length === 0 ? (
              <div className="rounded-md border border-dashed border-zinc-300 bg-zinc-50 px-3 py-4 text-center text-xs text-zinc-500">
                所有代理線皆已授權
              </div>
            ) : (
              <form onSubmit={handleAdd} className="space-y-3">
                <label className="block">
                  <span className="mb-1.5 block text-xs font-medium text-zinc-700">
                    代理線 *
                  </span>
                  <select
                    value={pickerLineId}
                    onChange={(e) => setPickerLineId(e.target.value)}
                    required
                    className="h-9 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent"
                  >
                    <option value="">請選擇</option>
                    {candidateLines.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.code} · {l.name}
                        {!l.enabled ? "（已停用）" : ""}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="mb-1.5 block text-xs font-medium text-zinc-700">
                    備註（選填）
                  </span>
                  <input
                    type="text"
                    value={pickerNotes}
                    onChange={(e) => setPickerNotes(e.target.value)}
                    maxLength={1024}
                    className="h-9 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent"
                    placeholder="例：2026-Q2 授權"
                  />
                </label>
                <button
                  type="submit"
                  disabled={granting || !pickerLineId}
                  className="inline-flex h-9 w-full items-center justify-center gap-2 rounded-md bg-zinc-900 px-4 text-sm font-medium text-white hover:bg-zinc-800 transition-colors disabled:opacity-50"
                >
                  {granting ? "處理中..." : "新增授權"}
                </button>
              </form>
            )}
          </section>
        </div>

        <div className="flex justify-end border-t border-zinc-200 px-6 py-3">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center justify-center gap-2 h-9 px-4 rounded-md border border-zinc-200 bg-white text-zinc-900 text-sm font-medium hover:bg-zinc-100 transition-colors"
          >
            關閉
          </button>
        </div>
      </div>
    </div>
  );
}
