"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { apiFetch, ApiError } from "@/app/lib/api";
import type {
  AgentLine,
  AgentLineService,
  CursorList,
  Service,
} from "@/app/lib/types";
import { usePlatformAuth } from "../../components/AuthContext";

// Super-admin entitlement management. Matches the agent-user page layout:
// row-per-agent-line table; click a row to open a modal with toggle switches
// for each service. Pills in the table show which services each line has
// currently enabled.

type EntitlementsResp = { data: AgentLineService[] };
type EnabledFilter = "all" | "true" | "false";

export default function EntitlementsPage() {
  const { token, isAuthed } = usePlatformAuth();

  const [lines, setLines] = useState<AgentLine[]>([]);
  const [services, setServices] = useState<Service[]>([]);
  const [entMap, setEntMap] = useState<Map<string, AgentLineService[]>>(
    new Map(),
  );
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);

  const [query, setQuery] = useState("");
  const [enabledFilter, setEnabledFilter] = useState<EnabledFilter>("all");

  const [selected, setSelected] = useState<AgentLine | null>(null);
  const [modalEnts, setModalEnts] = useState<AgentLineService[]>([]);
  const [modalLoading, setModalLoading] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const serviceById = useMemo(
    () => new Map(services.map((s) => [s.id, s])),
    [services],
  );

  // Fetch entitlements for a batch of lines so the pill column can render
  // without a round-trip per hover. Errors fall back to empty so the row still
  // displays.
  const loadEntitlementsFor = useCallback(
    async (list: AgentLine[]) => {
      // `token` may be null under cookie-session auth; rely on `isAuthed`.
      if (!isAuthed || list.length === 0) return;
      const results = await Promise.all(
        list.map((l) =>
          apiFetch<EntitlementsResp>(
            `/api/v1/admin/agent-lines/${l.id}/entitlements`,
            { token },
          )
            .then((res) => ({ id: l.id, items: res.data ?? [] }))
            .catch(() => ({ id: l.id, items: [] as AgentLineService[] })),
        ),
      );
      setEntMap((prev) => {
        const next = new Map(prev);
        for (const r of results) next.set(r.id, r.items);
        return next;
      });
    },
    [isAuthed, token],
  );

  const fetchLines = useCallback(async () => {
    if (!isAuthed) return;
    setLoading(true);
    setListError(null);
    try {
      const params = new URLSearchParams();
      params.set("limit", "200");
      if (query.trim()) params.set("q", query.trim());
      if (enabledFilter !== "all") params.set("enabled", enabledFilter);
      const res = await apiFetch<CursorList<AgentLine>>(
        `/api/v1/admin/agent-lines?${params.toString()}`,
        { token },
      );
      const rows = res.data ?? [];
      setLines(rows);
      setEntMap(new Map());
      void loadEntitlementsFor(rows);
    } catch (err) {
      setListError(
        err instanceof ApiError
          ? err.message || "無法載入代理線"
          : "無法載入代理線",
      );
    } finally {
      setLoading(false);
    }
  }, [isAuthed, token, query, enabledFilter, loadEntitlementsFor]);

  useEffect(() => {
    if (!isAuthed) return;
    void (async () => {
      try {
        const res = await apiFetch<CursorList<Service>>(
          "/api/v1/admin/services?limit=200",
          { token },
        );
        setServices(res.data ?? []);
      } catch {
        // silent — modal will render "無可用服務" if we can't fetch
      }
    })();
  }, [isAuthed, token]);

  useEffect(() => {
    if (!isAuthed) return;
    void fetchLines();
  }, [isAuthed, fetchLines]);

  useEffect(() => {
    if (!selected) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeModal();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected]);

  const openModal = async (line: AgentLine) => {
    if (!isAuthed) return;
    setSelected(line);
    setModalEnts([]);
    setModalError(null);
    setActionError(null);
    setModalLoading(true);
    try {
      const res = await apiFetch<EntitlementsResp>(
        `/api/v1/admin/agent-lines/${line.id}/entitlements`,
        { token },
      );
      const items = res.data ?? [];
      setModalEnts(items);
      setEntMap((prev) => {
        const next = new Map(prev);
        next.set(line.id, items);
        return next;
      });
    } catch (err) {
      setModalError(
        err instanceof ApiError
          ? err.message || "無法載入授權資料"
          : "無法載入授權資料",
      );
    } finally {
      setModalLoading(false);
    }
  };

  const closeModal = () => {
    setSelected(null);
    setModalEnts([]);
    setModalError(null);
    setActionError(null);
    setPendingAction(null);
  };

  const toggleServiceForLine = async (service: Service, current: boolean) => {
    if (!selected || !isAuthed) return;
    const next = !current;
    setPendingAction(`svc:${service.id}`);
    setActionError(null);
    try {
      await apiFetch<AgentLineService>(
        `/api/v1/admin/agent-lines/${selected.id}/services/${service.id}`,
        {
          method: "PUT",
          token,
          body: { enabled: next },
        },
      );
      const res = await apiFetch<EntitlementsResp>(
        `/api/v1/admin/agent-lines/${selected.id}/entitlements`,
        { token },
      );
      const items = res.data ?? [];
      setModalEnts(items);
      setEntMap((prev) => {
        const m = new Map(prev);
        m.set(selected.id, items);
        return m;
      });
    } catch (err) {
      setActionError(
        err instanceof ApiError
          ? err.message || "更新授權失敗"
          : "更新授權失敗",
      );
    } finally {
      setPendingAction(null);
    }
  };

  const busy = pendingAction !== null;

  const enabledServiceNames = (
    lineId: string,
  ): { loading: boolean; names: string[] } => {
    const list = entMap.get(lineId);
    if (!list) return { loading: true, names: [] };
    const names = list
      .filter((e) => e.enabled)
      .map((e) => serviceById.get(e.service_id)?.name ?? "")
      .filter(Boolean);
    return { loading: false, names };
  };

  const modalEntByServiceId = useMemo(
    () => new Map(modalEnts.map((e) => [e.service_id, e])),
    [modalEnts],
  );

  return (
    <div className="space-y-5">
      <header className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold text-zinc-900 sm:text-2xl">授權設定</h1>
          <p className="text-xs text-zinc-600 sm:text-sm">
            點擊代理線開啟授權面板，逐項啟用該代理線可提供的服務
          </p>
        </div>
        <div className="text-xs text-zinc-500">
          目前載入{" "}
          <span className="font-semibold text-zinc-900">{lines.length}</span>{" "}
          條代理線
        </div>
      </header>

      <section className="flex flex-col gap-3 rounded-lg border border-zinc-200 bg-white p-3 sm:flex-row sm:flex-wrap sm:items-center">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void fetchLines();
          }}
          className="flex flex-1 min-w-0 items-center gap-2 rounded-md border border-zinc-300 bg-white px-3 h-10 sm:h-9"
        >
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜尋代理編號或名稱"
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
          {(["all", "true", "false"] as const).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setEnabledFilter(s)}
              className={[
                "rounded-sm px-3 py-1.5 text-xs font-medium transition-colors sm:py-1",
                enabledFilter === s
                  ? "bg-zinc-900 text-white"
                  : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900",
              ].join(" ")}
            >
              {s === "all" ? "全部" : s === "true" ? "啟用" : "停用"}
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
                <th className="px-4 py-3 text-left">代理線</th>
                <th className="px-4 py-3 text-left">已授權服務</th>
                <th className="px-4 py-3 text-left">狀態</th>
                <th className="px-4 py-3 text-right w-10"></th>
              </tr>
            </thead>
            <tbody>
              {loading && (
                <tr>
                  <td
                    colSpan={4}
                    className="px-4 py-12 text-center text-xs text-zinc-500"
                  >
                    處理中...
                  </td>
                </tr>
              )}
              {!loading &&
                lines.map((l) => {
                  const { loading: entLoading, names } = enabledServiceNames(
                    l.id,
                  );
                  return (
                    <tr
                      key={l.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => void openModal(l)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          void openModal(l);
                        }
                      }}
                      className="border-b border-zinc-200 last:border-0 hover:bg-zinc-50 cursor-pointer focus:bg-zinc-50 focus:outline-none"
                    >
                      <td className="px-4 py-3 text-sm text-zinc-900">
                        <div className="flex items-center gap-3">
                          <span className="inline-flex h-5 items-center rounded-md bg-zinc-100 px-2 font-mono text-xs font-medium text-zinc-700">
                            {l.code}
                          </span>
                          <span className="font-medium text-zinc-900">
                            {l.name}
                          </span>
                          {l.contact && (
                            <span className="text-xs text-zinc-500">
                              {l.contact}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs text-zinc-700 max-w-[320px]">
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
                        {l.enabled ? (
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
              {!loading && lines.length === 0 && (
                <tr>
                  <td
                    colSpan={4}
                    className="px-4 py-12 text-center text-sm text-zinc-500"
                  >
                    沒有符合條件的代理線
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Mobile card list */}
        <div className="divide-y divide-zinc-200 md:hidden">
          {loading ? (
            <div className="px-4 py-10 text-center text-xs text-zinc-500">
              處理中...
            </div>
          ) : lines.length === 0 ? (
            <div className="px-4 py-10 text-center text-sm text-zinc-500">
              沒有符合條件的代理線
            </div>
          ) : (
            lines.map((l) => {
              const { loading: entLoading, names } = enabledServiceNames(l.id);
              return (
                <button
                  key={l.id}
                  type="button"
                  onClick={() => void openModal(l)}
                  className="flex w-full flex-col gap-2 px-4 py-3 text-left hover:bg-zinc-50 focus:bg-zinc-50 focus:outline-none"
                >
                  <div className="flex items-center gap-2">
                    <span className="inline-flex h-5 items-center rounded-md bg-zinc-100 px-2 font-mono text-xs font-medium text-zinc-700">
                      {l.code}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-sm font-medium text-zinc-900">
                      {l.name}
                    </span>
                    {l.enabled ? (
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
                  </div>
                  {l.contact && (
                    <div className="text-xs text-zinc-500">{l.contact}</div>
                  )}
                  <div className="text-xs">
                    <span className="mr-2 text-zinc-500">已授權：</span>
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
            aria-labelledby="line-modal-title"
            className="relative z-10 w-full max-w-lg max-h-[90vh] overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-2xl flex flex-col"
          >
            <div className="flex items-start justify-between gap-2 border-b border-zinc-200 px-4 py-3 sm:px-6 sm:py-4">
              <div className="flex items-center gap-2 sm:gap-3 min-w-0">
                <span className="inline-flex h-9 items-center rounded-md bg-zinc-100 px-2 font-mono text-xs font-semibold text-zinc-700 sm:h-11 sm:px-3 sm:text-sm">
                  {selected.code}
                </span>
                <div className="min-w-0">
                  <h2
                    id="line-modal-title"
                    className="truncate text-sm font-semibold text-zinc-900 sm:text-base"
                  >
                    {selected.name}
                  </h2>
                  {selected.contact && (
                    <div className="text-[11px] text-zinc-500">
                      {selected.contact}
                    </div>
                  )}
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
                            <div className="truncate font-mono text-[11px] text-zinc-500">
                              {svc.code}
                            </div>
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={enabled}
                            disabled={busy}
                            onClick={() => void toggleServiceForLine(svc, enabled)}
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

            <div className="border-t border-zinc-200 px-4 py-3 bg-zinc-50 flex items-center justify-between sm:px-6">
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
              <div className="text-xs text-zinc-500">
                已授權{" "}
                <span className="font-semibold text-zinc-900">
                  {modalEnts.filter((e) => e.enabled).length}
                </span>{" "}
                / {services.length}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
