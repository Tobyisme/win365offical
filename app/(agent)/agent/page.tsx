"use client";

import { useEffect, useMemo, useState } from "react";
import { apiFetch, ApiError } from "@/app/lib/api";
import type { Service, ServiceAccessLog, User } from "@/app/lib/types";
import { useAgentAuth } from "../components/AuthContext";

// Base URL the customer LIFF is reachable at. Baked at build time so the
// agent can copy an invite link that points to the right host. Falls back
// to the current origin for local dev where all subdomains share one host.
const LIFF_BASE_URL = process.env.NEXT_PUBLIC_LIFF_URL ?? "";

type DashboardResponse = {
  user_count: number;
  active_service_count: number;
  today_launches: number;
  recent_launches: ServiceAccessLog[];
};

function formatDateTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString("zh-TW");
  } catch {
    return iso;
  }
}

export default function AgentDashboardPage() {
  const { token, agentCode, isAuthed } = useAgentAuth();
  const [data, setData] = useState<DashboardResponse | null>(null);
  const [serviceMap, setServiceMap] = useState<Map<string, Service>>(new Map());
  const [userMap, setUserMap] = useState<Map<string, User>>(new Map());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // `token` may be null under cookie-session auth; `isAuthed` already
    // implies the admin is resolved and agentCode is set.
    if (!isAuthed || !agentCode) return;
    let cancelled = false;
    setLoading(true);
    setError(null);

    (async () => {
      try {
        const [dash, svcRes] = await Promise.all([
          apiFetch<DashboardResponse>("/api/v1/admin/dashboard", {
            token,
            agentCode,
          }),
          apiFetch<{ data: Service[] }>("/api/v1/admin/agent/services", {
            token,
            agentCode,
          }).catch(() => ({ data: [] as Service[] })),
        ]);
        if (cancelled) return;
        setData(dash);
        setServiceMap(new Map((svcRes.data ?? []).map((s) => [s.id, s])));

        const uniqueUserIds = Array.from(
          new Set((dash.recent_launches ?? []).map((r) => r.user_id)),
        );
        if (uniqueUserIds.length > 0) {
          const users = await Promise.all(
            uniqueUserIds.map((id) =>
              apiFetch<User>(`/api/v1/admin/users/${id}`, {
                token,
                agentCode,
              })
                .then((u) => ({ id, user: u as User | null }))
                .catch(() => ({ id, user: null as User | null })),
            ),
          );
          if (cancelled) return;
          const m = new Map<string, User>();
          for (const { id, user } of users) {
            if (user) m.set(id, user);
          }
          setUserMap(m);
        }
        setLoading(false);
      } catch (err) {
        if (cancelled) return;
        if (err instanceof ApiError) {
          setError(err.message || "無法載入儀表板資料");
        } else {
          setError("無法載入儀表板資料");
        }
        setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isAuthed, token, agentCode]);

  const cards = [
    {
      label: "我的用戶數",
      value: data?.user_count ?? 0,
      hint: "綁定本代理線的用戶",
    },
    {
      label: "啟用服務",
      value: data?.active_service_count ?? 0,
      hint: "本代理線可用服務",
    },
    {
      label: "今日啟動",
      value: data?.today_launches ?? 0,
      hint: "今日服務啟動次數",
    },
  ];

  const recent = data?.recent_launches ?? [];

  const inviteLink = useMemo(() => {
    if (!agentCode) return "";
    const base =
      LIFF_BASE_URL ||
      (typeof window !== "undefined" ? window.location.origin : "");
    if (!base) return "";
    return `${base.replace(/\/$/, "")}/?ref=${agentCode}`;
  }, [agentCode]);

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-xl font-semibold text-zinc-900 sm:text-2xl">儀表板</h1>
        <p className="text-xs text-zinc-600 sm:text-sm">代理線概況與最近動態</p>
      </header>

      {inviteLink && <InviteLinkCard url={inviteLink} />}

      {error && (
        <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          {error}
        </div>
      )}

      <section className="grid grid-cols-1 gap-3 sm:grid-cols-3 lg:gap-4">
        {cards.map((c) => (
          <div
            key={c.label}
            className="rounded-lg border border-zinc-200 bg-white p-4 lg:p-5"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs text-zinc-500">{c.label}</span>
            </div>
            <div className="mt-2 text-2xl font-semibold text-zinc-900 lg:text-3xl">
              {loading ? "—" : c.value}
            </div>
            <div className="mt-1 text-[11px] text-zinc-500">{c.hint}</div>
          </div>
        ))}
      </section>

      <section className="rounded-lg border border-zinc-200 bg-white">
        <div className="flex items-center justify-between border-b border-zinc-200 px-4 py-3 sm:px-5 sm:py-4">
          <h2 className="text-sm font-semibold text-zinc-900">近期啟動</h2>
          <span className="text-[11px] text-zinc-500">最新 10 筆</span>
        </div>
        {/* Desktop table */}
        <div className="hidden overflow-x-auto md:block">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="bg-zinc-50 border-b border-zinc-200 text-xs font-medium text-zinc-500 uppercase tracking-wider">
              <tr>
                <th className="px-4 py-3 text-left">時間</th>
                <th className="px-4 py-3 text-left">用戶</th>
                <th className="px-4 py-3 text-left">服務</th>
                <th className="px-4 py-3 text-left">結果</th>
              </tr>
            </thead>
            <tbody>
              {loading && (
                <tr>
                  <td
                    colSpan={4}
                    className="px-4 py-8 text-center text-xs text-zinc-500"
                  >
                    處理中...
                  </td>
                </tr>
              )}
              {!loading &&
                recent.map((a) => {
                  const u = userMap.get(a.user_id);
                  const svc = serviceMap.get(a.service_id);
                  return (
                    <tr
                      key={a.id}
                      className="border-b border-zinc-200 last:border-0 hover:bg-zinc-50"
                    >
                      <td className="px-4 py-3 text-xs text-zinc-600 whitespace-nowrap">
                        {formatDateTime(a.launched_at)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2.5">
                          <span className="flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-full bg-zinc-100 text-[11px] font-semibold text-zinc-700">
                            {u?.picture_url ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={u.picture_url}
                                alt={u.display_name ?? "user"}
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              <span>
                                {(u?.display_name ?? "?").slice(0, 1)}
                              </span>
                            )}
                          </span>
                          <span className="text-sm text-zinc-900">
                            {u?.display_name ?? "—"}
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-sm text-zinc-900">
                        {svc?.name ?? "—"}
                      </td>
                      <td className="px-4 py-3">
                        {a.success ? (
                          <span className="inline-flex items-center gap-1.5 h-5 px-2 rounded-md bg-emerald-50 text-emerald-700 text-xs font-medium">
                            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                            成功
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 h-5 px-2 rounded-md bg-red-50 text-red-700 text-xs font-medium">
                            <span className="h-1.5 w-1.5 rounded-full bg-red-500" />
                            {a.error_code ?? "失敗"}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              {!loading && recent.length === 0 && (
                <tr>
                  <td
                    colSpan={4}
                    className="px-4 py-12 text-center text-sm text-zinc-500"
                  >
                    尚無啟動紀錄
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Mobile card list */}
        <div className="divide-y divide-zinc-200 md:hidden">
          {loading ? (
            <div className="px-4 py-8 text-center text-xs text-zinc-500">
              處理中...
            </div>
          ) : recent.length === 0 ? (
            <div className="px-4 py-12 text-center text-sm text-zinc-500">
              尚無啟動紀錄
            </div>
          ) : (
            recent.map((a) => {
              const u = userMap.get(a.user_id);
              const svc = serviceMap.get(a.service_id);
              return (
                <div key={a.id} className="px-4 py-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-zinc-100 text-xs font-semibold text-zinc-700">
                        {u?.picture_url ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={u.picture_url}
                            alt={u.display_name ?? "user"}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <span>{(u?.display_name ?? "?").slice(0, 1)}</span>
                        )}
                      </span>
                      <div className="min-w-0">
                        <div className="truncate text-sm font-medium text-zinc-900">
                          {u?.display_name ?? "—"}
                        </div>
                        <div className="truncate text-xs text-zinc-600">
                          {svc?.name ?? "—"}
                        </div>
                      </div>
                    </div>
                    {a.success ? (
                      <span className="shrink-0 inline-flex items-center gap-1.5 h-5 px-2 rounded-md bg-emerald-50 text-emerald-700 text-xs font-medium">
                        <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                        成功
                      </span>
                    ) : (
                      <span className="shrink-0 inline-flex items-center gap-1.5 h-5 px-2 rounded-md bg-red-50 text-red-700 text-xs font-medium">
                        <span className="h-1.5 w-1.5 rounded-full bg-red-500" />
                        {a.error_code ?? "失敗"}
                      </span>
                    )}
                  </div>
                  <div className="mt-1.5 font-mono text-[11px] text-zinc-500">
                    {formatDateTime(a.launched_at)}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>
    </div>
  );
}

function InviteLinkCard({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
      } else {
        // Fallback for insecure contexts (http://) where Clipboard API is
        // unavailable. A hidden textarea + execCommand still works in most
        // browsers.
        const ta = document.createElement("textarea");
        ta.value = url;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
      }
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore
    }
  };

  return (
    <section className="rounded-lg border border-zinc-200 bg-white p-4 lg:p-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className="text-sm font-semibold text-zinc-900">客戶邀請連結</h2>
          <p className="mt-1 text-xs text-zinc-500">
            用 LINE 傳給客戶，點擊後會自動綁定到你這條代理線
          </p>
        </div>
        <button
          type="button"
          onClick={handleCopy}
          className="shrink-0 inline-flex items-center justify-center gap-1.5 h-10 w-full px-3 rounded-md border border-zinc-300 bg-white text-sm font-medium text-zinc-700 hover:bg-zinc-50 active:bg-zinc-100 transition-colors sm:h-8 sm:w-auto sm:text-xs"
        >
          {copied ? "已複製" : "複製連結"}
        </button>
      </div>
      <div className="mt-3 rounded-md border border-zinc-200 bg-zinc-50 px-3 py-2 font-mono text-xs text-zinc-700 break-all select-all">
        {url}
      </div>
    </section>
  );
}
