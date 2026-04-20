"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { apiFetch, ApiError } from "@/app/lib/api";
import type { AgentLine, Banner, CursorList } from "@/app/lib/types";
import { isSafeExternalURL } from "@/app/lib/url-safety";
import { usePlatformAuth } from "../../components/AuthContext";

// Banner ad management — list + create + edit + enable toggle + delete.
// Backend contract: GET/POST/PATCH/DELETE /api/v1/admin/banners[/:id].

// Hard-coded spec text surfaced in the modal so operators don't upload 100KB
// thumbnails or 4K wallpapers. Mirrors the backend's accepted range.
const IMAGE_SPEC_LINES = [
  "建議尺寸：1920×1080（16:9）",
  "最小 1280×720、最大 2560×1440",
  "檔案 ≤600KB",
  "格式：PNG / JPG / WebP",
];

// datetime-local <-> ISO helpers. The native input emits "YYYY-MM-DDTHH:mm"
// with no TZ; we turn that into a real ISO string (local TZ → UTC) on save,
// and invert on load so editing round-trips cleanly.
function isoToLocalInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  // Offset by the local TZ so toISOString slice reflects wall-clock time.
  const tz = d.getTimezoneOffset() * 60_000;
  return new Date(d.getTime() - tz).toISOString().slice(0, 16);
}

function localInputToISO(local: string): string | null {
  if (!local) return null;
  const d = new Date(local);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

function formatWindow(starts: string | null, ends: string | null): string | null {
  if (!starts && !ends) return null;
  const fmt = (iso: string | null) => {
    if (!iso) return "∞";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString("zh-TW", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  };
  return `${fmt(starts)} ~ ${fmt(ends)}`;
}

export default function BannersPage() {
  const { token, isAuthed } = usePlatformAuth();
  const [banners, setBanners] = useState<Banner[]>([]);
  const [agentLines, setAgentLines] = useState<AgentLine[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Banner | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // id → agent line for rendering chip codes on the list cards and the form.
  // Rebuilt only when the lines list changes; cheap enough to always rebuild.
  const agentLineById = useMemo(() => {
    const m = new Map<string, AgentLine>();
    for (const al of agentLines) m.set(al.id, al);
    return m;
  }, [agentLines]);

  const fetchBanners = useCallback(async () => {
    if (!isAuthed) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{ data: Banner[] }>("/api/v1/admin/banners", { token });
      // Keep list stable across re-fetches — server may or may not sort.
      const sorted = [...(res?.data ?? [])].sort((a, b) => a.position - b.position);
      setBanners(sorted);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "載入 banner 失敗");
    } finally {
      setLoading(false);
    }
  }, [isAuthed, token]);

  // Fetch a reasonable page of agent lines once the user authenticates. The
  // list is used both by the list cards (to map id → code) and by the form
  // modal (to populate the chip picker). 200 is well above the product's
  // expected line count; we surface any truncation silently — if we ever run
  // into it we'll switch to a search-as-you-type picker.
  const fetchAgentLines = useCallback(async () => {
    if (!isAuthed) return;
    try {
      const params = new URLSearchParams({ limit: "200" });
      const res = await apiFetch<CursorList<AgentLine>>(
        `/api/v1/admin/agent-lines?${params.toString()}`,
        { token },
      );
      setAgentLines(res.data ?? []);
    } catch {
      // Non-fatal — the form degrades to a plain "empty list" state and the
      // list cards fall back to raw UUIDs. We still render the banner CRUD.
    }
  }, [isAuthed, token]);

  useEffect(() => {
    if (!isAuthed) return;
    void fetchBanners();
    void fetchAgentLines();
  }, [isAuthed, fetchBanners, fetchAgentLines]);

  const handleToggleEnabled = async (b: Banner) => {
    if (!isAuthed) return;
    setBusyId(b.id);
    try {
      await apiFetch<Banner>(`/api/v1/admin/banners/${b.id}`, {
        method: "PATCH",
        token,
        body: { enabled: !b.enabled },
      });
      await fetchBanners();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "切換啟用狀態失敗");
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (b: Banner) => {
    if (!isAuthed) return;
    if (!confirm(`此操作將刪除 banner「${b.title || b.id}」，確定嗎？`)) return;
    setBusyId(b.id);
    try {
      await apiFetch<void>(`/api/v1/admin/banners/${b.id}`, {
        method: "DELETE",
        token,
      });
      await fetchBanners();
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
          <h1 className="text-xl font-semibold tracking-tight text-zinc-900 sm:text-2xl">
            Banner 廣告
          </h1>
          <p className="mt-1 text-xs text-zinc-600 sm:text-sm">
            LIFF 首頁輪播圖；排序由小到大、在時間窗內且啟用者才會顯示
          </p>
        </div>
        <button
          type="button"
          onClick={() => setCreating(true)}
          className="inline-flex h-10 items-center justify-center gap-2 rounded-md bg-zinc-900 px-4 text-sm font-medium text-white hover:bg-zinc-800 transition-colors sm:h-9"
        >
          + 新增 banner
        </button>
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
      ) : banners.length === 0 ? (
        <div className="flex items-center justify-center rounded-lg border border-zinc-200 bg-white p-12 text-sm text-zinc-500">
          尚未建立任何 banner
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {banners.map((b) => {
            const windowLabel = formatWindow(b.starts_at, b.ends_at);
            return (
              <article
                key={b.id}
                className="flex flex-col overflow-hidden rounded-lg border border-zinc-200 bg-white"
              >
                <div className="relative aspect-video w-full bg-zinc-100">
                  {b.image_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={b.image_url}
                      alt={b.title}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="grid h-full w-full place-items-center text-xs text-zinc-400">
                      無圖片
                    </div>
                  )}
                  <div className="absolute left-2 top-2 inline-flex items-center h-5 px-2 rounded-md bg-white/90 text-[11px] font-medium text-zinc-700 backdrop-blur">
                    排序 · {b.position}
                  </div>
                  <div className="absolute right-2 top-2">
                    {b.enabled ? (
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

                <div className="flex flex-1 flex-col gap-2 p-4">
                  <h3 className="text-sm font-semibold text-zinc-900 line-clamp-1">
                    {b.title || <span className="text-zinc-400">（無標題）</span>}
                  </h3>
                  {b.target_url ? (
                    <a
                      href={b.target_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="truncate text-xs text-zinc-600 hover:text-zinc-900"
                      title={b.target_url}
                    >
                      {b.target_url}
                      {b.target_blank && (
                        <span className="ml-1 text-zinc-400">↗</span>
                      )}
                    </a>
                  ) : (
                    <span className="text-xs text-zinc-400">無連結（不可點）</span>
                  )}
                  {windowLabel && (
                    <div className="text-[11px] text-zinc-500">{windowLabel}</div>
                  )}
                  <BannerScopeLine
                    agentLineIds={b.agent_line_ids}
                    agentLineById={agentLineById}
                  />
                </div>

                <div className="flex flex-wrap gap-1 border-t border-zinc-200 px-4 py-3">
                  <button
                    type="button"
                    onClick={() => setEditing(b)}
                    disabled={busyId === b.id}
                    className="inline-flex flex-1 items-center justify-center h-8 px-3 rounded-md text-sm font-medium text-zinc-700 hover:bg-zinc-100 transition-colors disabled:opacity-50"
                  >
                    編輯
                  </button>
                  <button
                    type="button"
                    onClick={() => handleToggleEnabled(b)}
                    disabled={busyId === b.id}
                    className={
                      b.enabled
                        ? "inline-flex flex-1 items-center justify-center h-8 px-3 rounded-md text-sm font-medium text-amber-700 hover:bg-amber-50 transition-colors disabled:opacity-50"
                        : "inline-flex flex-1 items-center justify-center h-8 px-3 rounded-md text-sm font-medium text-emerald-700 hover:bg-emerald-50 transition-colors disabled:opacity-50"
                    }
                  >
                    {busyId === b.id ? "處理中..." : b.enabled ? "停用" : "啟用"}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(b)}
                    disabled={busyId === b.id}
                    className="inline-flex flex-1 items-center justify-center h-8 px-3 rounded-md text-sm font-medium text-red-700 hover:bg-red-50 transition-colors disabled:opacity-50"
                  >
                    {busyId === b.id ? "處理中..." : "刪除"}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {creating && (
        <BannerFormModal
          title="新增 banner"
          subtitle="填寫圖片與可選欄位，存檔後出現在列表"
          initial={null}
          agentLines={agentLines}
          onClose={() => setCreating(false)}
          onSaved={() => {
            setCreating(false);
            void fetchBanners();
          }}
        />
      )}
      {editing && (
        <BannerFormModal
          title="編輯 banner"
          subtitle="未變更的欄位保留原值"
          initial={editing}
          agentLines={agentLines}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void fetchBanners();
          }}
        />
      )}
    </div>
  );
}

type BannerFormState = {
  title: string;
  image_url: string;
  target_url: string;
  target_blank: boolean;
  position: string;
  enabled: boolean;
  starts_at_local: string;
  ends_at_local: string;
  // "global" = empty agent_line_ids (everyone), "restricted" = non-empty.
  // Radio UI state; the actual ids live below.
  scope_mode: "global" | "restricted";
  agent_line_ids: string[];
};

function initialForm(banner: Banner | null): BannerFormState {
  const ids = banner?.agent_line_ids ?? [];
  return {
    title: banner?.title ?? "",
    image_url: banner?.image_url ?? "",
    target_url: banner?.target_url ?? "",
    target_blank: banner?.target_blank ?? false,
    position: banner ? String(banner.position) : "0",
    enabled: banner?.enabled ?? true,
    starts_at_local: isoToLocalInput(banner?.starts_at ?? null),
    ends_at_local: isoToLocalInput(banner?.ends_at ?? null),
    scope_mode: ids.length > 0 ? "restricted" : "global",
    agent_line_ids: ids,
  };
}

function BannerFormModal({
  title,
  subtitle,
  initial,
  agentLines,
  onClose,
  onSaved,
}: {
  title: string;
  subtitle: string;
  initial: Banner | null;
  agentLines: AgentLine[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { token, isAuthed } = usePlatformAuth();
  const [form, setForm] = useState<BannerFormState>(() => initialForm(initial));
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // Two equally valid ways to provide the image — tab state switches the UI,
  // but the payload always goes out as a single image_url string.
  const [imageSource, setImageSource] = useState<"upload" | "url">(
    initial?.image_url && !initial.image_url.startsWith("/api/v1/uploads/") ? "url" : "upload",
  );

  const update = <K extends keyof BannerFormState>(key: K, value: BannerFormState[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!isAuthed) return;

    const imageTrimmed = form.image_url.trim();
    if (!imageTrimmed) {
      setErr("圖片為必填（上傳或填入 URL）");
      return;
    }
    const targetTrimmed = form.target_url.trim();
    // target_url is optional — but if set it must be a real http(s) link so
    // LIFF navigation doesn't crash on javascript:/data: URLs.
    if (targetTrimmed && !isSafeExternalURL(targetTrimmed)) {
      setErr("目標連結必須是 http(s) 開頭的有效網址");
      return;
    }
    const positionNum = Number.parseInt(form.position, 10);
    if (!Number.isFinite(positionNum)) {
      setErr("排序必須為整數");
      return;
    }
    const startsISO = localInputToISO(form.starts_at_local);
    const endsISO = localInputToISO(form.ends_at_local);
    if (startsISO && endsISO && new Date(startsISO) >= new Date(endsISO)) {
      setErr("結束時間必須晚於開始時間");
      return;
    }

    // Scope payload: "global" always sends an empty array (explicitly clears
    // any prior restriction on PATCH). "Restricted" sends the picked ids but
    // we guard against an empty selection — an empty "restricted" list would
    // paradoxically hide the banner from everyone, which is never intended.
    const scopeIds =
      form.scope_mode === "global" ? [] : form.agent_line_ids;
    if (form.scope_mode === "restricted" && scopeIds.length === 0) {
      setErr("請至少選擇一條代理線，或切換為「所有代理線」");
      return;
    }

    setSubmitting(true);
    setErr(null);
    try {
      const body = {
        title: form.title.trim(),
        image_url: imageTrimmed,
        target_url: targetTrimmed,
        // target_blank is meaningless without a target_url; normalize to false.
        target_blank: targetTrimmed ? form.target_blank : false,
        position: positionNum,
        enabled: form.enabled,
        starts_at: startsISO,
        ends_at: endsISO,
        agent_line_ids: scopeIds,
      };
      if (initial) {
        await apiFetch<Banner>(`/api/v1/admin/banners/${initial.id}`, {
          method: "PATCH",
          token,
          body,
        });
      } else {
        await apiFetch<Banner>("/api/v1/admin/banners", {
          method: "POST",
          token,
          body,
        });
      }
      onSaved();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "儲存失敗");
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

        <form className="space-y-4 p-6" onSubmit={submit}>
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-xs font-medium text-zinc-700">圖片 *</span>
              <div className="inline-flex rounded-md border border-zinc-200 bg-zinc-50 p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setImageSource("upload")}
                  className={
                    imageSource === "upload"
                      ? "h-6 px-2 rounded bg-white text-zinc-900 font-medium shadow-sm"
                      : "h-6 px-2 text-zinc-500 hover:text-zinc-700"
                  }
                >
                  上傳
                </button>
                <button
                  type="button"
                  onClick={() => setImageSource("url")}
                  className={
                    imageSource === "url"
                      ? "h-6 px-2 rounded bg-white text-zinc-900 font-medium shadow-sm"
                      : "h-6 px-2 text-zinc-500 hover:text-zinc-700"
                  }
                >
                  外部 URL
                </button>
              </div>
            </div>

            {form.image_url && (
              <div className="mb-2 overflow-hidden rounded-md border border-zinc-200 bg-zinc-50">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={form.image_url}
                  alt=""
                  className="aspect-video w-full object-cover"
                />
              </div>
            )}

            {imageSource === "upload" ? (
              <ImageUploadControl
                value={form.image_url}
                onChange={(url) => update("image_url", url)}
              />
            ) : (
              <input
                type="url"
                value={form.image_url}
                onChange={(e) => update("image_url", e.target.value)}
                placeholder="https://cdn.example.com/banner.jpg"
                className="h-9 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent"
              />
            )}

            <ul className="mt-2 space-y-0.5 text-[11px] text-zinc-500">
              {IMAGE_SPEC_LINES.map((line) => (
                <li key={line}>· {line}</li>
              ))}
            </ul>
          </div>

          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-zinc-700">
              標題（選填，用作 alt / 無障礙說明）
            </span>
            <input
              value={form.title}
              onChange={(e) => update("title", e.target.value)}
              placeholder="例：春季活動開跑"
              className="h-9 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent"
            />
          </label>

          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-zinc-700">
              目標連結（選填，留空則不可點）
            </span>
            <input
              type="url"
              value={form.target_url}
              onChange={(e) => update("target_url", e.target.value)}
              placeholder="https://..."
              className="h-9 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent"
            />
          </label>

          <label
            className={
              form.target_url.trim()
                ? "flex items-center justify-between rounded-md border border-zinc-200 bg-white px-3 py-2.5"
                : "flex items-center justify-between rounded-md border border-zinc-200 bg-zinc-50 px-3 py-2.5 opacity-60"
            }
          >
            <span className="text-sm font-medium text-zinc-900">
              以新分頁開啟
              {!form.target_url.trim() && (
                <span className="ml-2 text-[11px] font-normal text-zinc-500">
                  （需先填目標連結）
                </span>
              )}
            </span>
            <input
              type="checkbox"
              checked={form.target_blank}
              disabled={!form.target_url.trim()}
              onChange={(e) => update("target_blank", e.target.checked)}
              className="h-4 w-4 rounded border-zinc-300 text-zinc-900 focus:ring-zinc-900"
            />
          </label>

          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-zinc-700">排序</span>
            <input
              type="number"
              value={form.position}
              onChange={(e) => update("position", e.target.value)}
              className="h-9 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent"
            />
            <p className="mt-1 text-[11px] text-zinc-500">數字越小越前面</p>
          </label>

          <BannerScopePicker
            mode={form.scope_mode}
            agentLineIds={form.agent_line_ids}
            agentLines={agentLines}
            onModeChange={(mode) => {
              update("scope_mode", mode);
              // Clearing the list when switching to "global" keeps the body
              // payload clean and avoids surprising users who toggle back.
              if (mode === "global") update("agent_line_ids", []);
            }}
            onIdsChange={(ids) => update("agent_line_ids", ids)}
          />

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1.5 block text-xs font-medium text-zinc-700">
                開始時間（選填）
              </span>
              <input
                type="datetime-local"
                value={form.starts_at_local}
                onChange={(e) => update("starts_at_local", e.target.value)}
                className="h-9 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent"
              />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-xs font-medium text-zinc-700">
                結束時間（選填）
              </span>
              <input
                type="datetime-local"
                value={form.ends_at_local}
                onChange={(e) => update("ends_at_local", e.target.value)}
                className="h-9 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent"
              />
            </label>
          </div>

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

          {err && (
            <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {err}
            </div>
          )}

          <div className="-mx-6 flex justify-end gap-2 border-t border-zinc-200 px-6 pt-4 mt-2">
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
              {submitting ? "處理中..." : initial ? "儲存" : "建立"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ImageUploadControl mirrors the upload flow from services/page.tsx so the
// cookie-auth multipart POST stays consistent across the platform admin.
function ImageUploadControl({
  value,
  onChange,
}: {
  value: string;
  onChange: (url: string) => void;
}) {
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const handleFile = async (file: File) => {
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
      setUploadError("僅支援 PNG / JPEG / WebP");
      return;
    }
    // 600KB spec — fail fast client-side; server still re-validates.
    if (file.size > 600 * 1024) {
      setUploadError("檔案過大（上限 600KB）");
      return;
    }
    setUploading(true);
    setUploadError(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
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
        onChange(json.url);
      }
    } catch {
      setUploadError("上傳失敗，請重試");
    } finally {
      setUploading(false);
    }
  };

  return (
    <div>
      <div className="flex items-center gap-2">
        <label
          className={
            uploading
              ? "inline-flex h-9 cursor-wait items-center rounded-md border border-zinc-300 bg-zinc-100 px-3 text-xs font-medium text-zinc-500"
              : "inline-flex h-9 cursor-pointer items-center rounded-md border border-zinc-300 bg-white px-3 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
          }
        >
          {uploading ? "上傳中…" : value ? "重新上傳" : "選擇圖片"}
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            disabled={uploading}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleFile(f);
              e.target.value = "";
            }}
            className="hidden"
          />
        </label>
        {value && (
          <code className="min-w-0 flex-1 truncate rounded border border-zinc-200 bg-zinc-50 px-2 py-1 font-mono text-[11px] text-zinc-600">
            {value}
          </code>
        )}
      </div>
      {uploadError && <p className="mt-1.5 text-xs text-red-600">{uploadError}</p>}
    </div>
  );
}

// BannerScopeLine renders the scope strip on each list card. Global banners
// get an italic muted "全部代理線" label; restricted ones get a compact chip
// list of line codes. Unknown ids (e.g. a line was deleted under the banner)
// fall back to a short UUID prefix so the row is still legible.
function BannerScopeLine({
  agentLineIds,
  agentLineById,
}: {
  agentLineIds: string[];
  agentLineById: Map<string, AgentLine>;
}) {
  if (!agentLineIds || agentLineIds.length === 0) {
    return (
      <div className="text-[11px] italic text-zinc-400">顯示範圍：全部代理線</div>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-1">
      <span className="text-[11px] text-zinc-500">顯示範圍：</span>
      {agentLineIds.map((id) => {
        const line = agentLineById.get(id);
        const label = line ? line.code : id.slice(0, 8);
        const title = line ? `${line.code} · ${line.name}` : id;
        return (
          <span
            key={id}
            title={title}
            className="inline-flex items-center h-5 px-1.5 rounded bg-zinc-100 text-zinc-700 font-mono text-[10px]"
          >
            {label}
          </span>
        );
      })}
    </div>
  );
}

// BannerScopePicker is the radio + chip picker rendered inside the create /
// edit form modal. It shows a dropdown of remaining agent lines — picking one
// adds a chip above; chips can be removed with ×. Kept in sync with the outer
// form state via callbacks so the modal owns persistence.
function BannerScopePicker({
  mode,
  agentLineIds,
  agentLines,
  onModeChange,
  onIdsChange,
}: {
  mode: "global" | "restricted";
  agentLineIds: string[];
  agentLines: AgentLine[];
  onModeChange: (mode: "global" | "restricted") => void;
  onIdsChange: (ids: string[]) => void;
}) {
  const selectedSet = useMemo(() => new Set(agentLineIds), [agentLineIds]);
  const available = useMemo(
    () => agentLines.filter((al) => !selectedSet.has(al.id)),
    [agentLines, selectedSet],
  );
  const lineById = useMemo(() => {
    const m = new Map<string, AgentLine>();
    for (const al of agentLines) m.set(al.id, al);
    return m;
  }, [agentLines]);

  const addId = (id: string) => {
    if (!id || selectedSet.has(id)) return;
    onIdsChange([...agentLineIds, id]);
  };
  const removeId = (id: string) => {
    onIdsChange(agentLineIds.filter((x) => x !== id));
  };

  return (
    <fieldset className="block">
      <legend className="mb-1.5 block text-xs font-medium text-zinc-700">
        顯示範圍
      </legend>
      <div className="space-y-2 rounded-md border border-zinc-200 bg-white p-3">
        <label className="flex items-center gap-2 text-sm text-zinc-900">
          <input
            type="radio"
            name="banner-scope"
            value="global"
            checked={mode === "global"}
            onChange={() => onModeChange("global")}
            className="h-4 w-4 text-zinc-900 focus:ring-zinc-900"
          />
          所有代理線（預設，任何 LIFF 使用者都會看到）
        </label>
        <label className="flex items-center gap-2 text-sm text-zinc-900">
          <input
            type="radio"
            name="banner-scope"
            value="restricted"
            checked={mode === "restricted"}
            onChange={() => onModeChange("restricted")}
            className="h-4 w-4 text-zinc-900 focus:ring-zinc-900"
          />
          指定代理線（僅綁定這些代理線的使用者看到）
        </label>

        {mode === "restricted" && (
          <div className="mt-1 space-y-2 border-t border-zinc-100 pt-2">
            {agentLineIds.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {agentLineIds.map((id) => {
                  const al = lineById.get(id);
                  const label = al ? `${al.code} · ${al.name}` : id.slice(0, 8);
                  return (
                    <span
                      key={id}
                      className="inline-flex items-center gap-1 h-6 px-2 rounded-md bg-zinc-900 text-white text-xs"
                    >
                      {label}
                      <button
                        type="button"
                        onClick={() => removeId(id)}
                        className="text-white/70 hover:text-white"
                        aria-label={`移除 ${label}`}
                      >
                        ×
                      </button>
                    </span>
                  );
                })}
              </div>
            ) : (
              <p className="text-[11px] text-zinc-500">尚未選擇代理線</p>
            )}

            <div>
              <select
                value=""
                onChange={(e) => {
                  addId(e.target.value);
                  e.currentTarget.value = "";
                }}
                disabled={available.length === 0}
                className="h-9 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent disabled:bg-zinc-50 disabled:text-zinc-400"
              >
                <option value="">
                  {available.length === 0
                    ? "（所有代理線皆已加入）"
                    : "+ 加入代理線"}
                </option>
                {available.map((al) => (
                  <option key={al.id} value={al.id}>
                    {al.code} · {al.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}
      </div>
    </fieldset>
  );
}
