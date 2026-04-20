"use client";

// bailine / analysis — ported from upstream BacAnalysisTab.tsx.
//
// Same API/endpoint mapping as the other tabs. Upstream Card/Badge/Toast are
// inlined; lucide-react icons dropped. The sub-page toggle uses win369's
// zinc button palette instead of the upstream slate/dark pill.

import { useEffect, useState } from "react";

import { ApiError } from "@/app/lib/api";

import { bailineApi } from "./_lib/api";
import type { BacConfigEntry, BacPrediction, BacStats } from "./_lib/api";

type SubPage = "config" | "stats";

const CONFIG_FIELDS: {
  key: string;
  label: string;
  min: number;
  step: number;
}[] = [
  { key: "ev_threshold", label: "EV 門檻", min: 0, step: 0.01 },
  { key: "cooldown_minutes", label: "冷卻分鐘數", min: 0, step: 1 },
  { key: "streak_weight", label: "連牌權重", min: 0, step: 0.01 },
  { key: "pattern_weight", label: "型態權重", min: 0, step: 0.01 },
  { key: "ratio_weight", label: "比例權重", min: 0, step: 0.01 },
  { key: "min_rounds", label: "最少局數", min: 1, step: 1 },
];

const PREDICTION_LABELS: Record<string, string> = {
  player: "閒",
  banker: "莊",
  tie: "和",
};

type BadgeVariant = "blue" | "red" | "green" | "slate";

function predLabel(val: string | null): string {
  if (!val) return "—";
  return PREDICTION_LABELS[val] ?? val;
}

function predVariant(val: string | null): BadgeVariant {
  if (val === "player") return "blue";
  if (val === "banker") return "red";
  if (val === "tie") return "green";
  return "slate";
}

/* ───────── Inline UI primitives ───────── */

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

function RateBar({ rate, count }: { rate: number; count: number }) {
  const pct = Math.round(rate);
  return (
    <div className="flex items-center gap-2">
      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-zinc-100">
        <div
          className="h-full rounded-full bg-emerald-500 transition-all"
          style={{ width: `${pct}%` }}
        />
      </div>
      <span className="w-16 text-right text-xs font-semibold text-zinc-700">
        {pct}% <span className="text-zinc-400">/ {count}</span>
      </span>
    </div>
  );
}

function sessionTypeLabel(t: string): string {
  if (t === "follow") return "跟牌";
  if (t === "scan") return "掃描";
  if (t === "auto_scan") return "自動掃";
  return t;
}

/* ───────── Main ───────── */

export default function BailineAnalysisTab() {
  const [subPage, setSubPage] = useState<SubPage>("config");

  const [configEntries, setConfigEntries] = useState<BacConfigEntry[]>([]);
  const [configForm, setConfigForm] = useState<Record<string, number>>({});
  const [configLoading, setConfigLoading] = useState(true);
  const [configSaving, setConfigSaving] = useState(false);

  const [stats, setStats] = useState<BacStats | null>(null);
  const [predictions, setPredictions] = useState<BacPrediction[]>([]);
  const [statsLoading, setStatsLoading] = useState(true);

  const [toast, setToast] = useState("");

  const showToast = (message: string) => {
    setToast(message);
    setTimeout(() => setToast(""), 2500);
  };

  const loadConfig = async () => {
    setConfigLoading(true);
    try {
      const res = await bailineApi.analysis.getConfig();
      const raw = res.config;
      let entries: BacConfigEntry[];
      if (Array.isArray(raw)) {
        entries = raw;
      } else {
        entries = Object.entries(raw as Record<string, number>).map(
          ([k, v]) => ({
            key: k,
            value: v as number,
            updated_at: new Date().toISOString(),
          }),
        );
      }
      setConfigEntries(entries);
      const formValues: Record<string, number> = {};
      for (const entry of entries) formValues[entry.key] = entry.value;
      setConfigForm(formValues);
    } catch {
      showToast("載入參數失敗");
    } finally {
      setConfigLoading(false);
    }
  };

  const loadStats = async () => {
    setStatsLoading(true);
    try {
      const [statsRes, predsRes] = await Promise.all([
        bailineApi.stats.get(7),
        bailineApi.stats.predictions(50),
      ]);
      setStats(statsRes);
      setPredictions(predsRes.predictions);
    } catch {
      showToast("載入統計失敗");
    } finally {
      setStatsLoading(false);
    }
  };

  useEffect(() => {
    let cancelled = false;

    const init = async () => {
      setConfigLoading(true);
      setStatsLoading(true);
      try {
        const [configRes, statsRes, predsRes] = await Promise.all([
          bailineApi.analysis.getConfig(),
          bailineApi.stats.get(7),
          bailineApi.stats.predictions(50),
        ]);
        if (cancelled) return;

        const rawConfig = configRes.config;
        let entries: BacConfigEntry[];
        if (Array.isArray(rawConfig)) {
          entries = rawConfig;
        } else {
          entries = Object.entries(rawConfig as Record<string, number>).map(
            ([k, v]) => ({
              key: k,
              value: v as number,
              updated_at: new Date().toISOString(),
            }),
          );
        }
        setConfigEntries(entries);
        const formValues: Record<string, number> = {};
        for (const entry of entries) formValues[entry.key] = entry.value;
        setConfigForm(formValues);
        setStats(statsRes);
        setPredictions(predsRes.predictions);
      } finally {
        if (!cancelled) {
          setConfigLoading(false);
          setStatsLoading(false);
        }
      }
    };

    void init();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleSaveConfig = async () => {
    setConfigSaving(true);
    try {
      await bailineApi.analysis.updateConfig(configForm);
      showToast("參數已儲存");
      await loadConfig();
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : "儲存失敗");
    } finally {
      setConfigSaving(false);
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
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => setSubPage("config")}
          className={`h-9 rounded-md border px-4 text-sm font-medium transition-colors ${
            subPage === "config"
              ? "border-zinc-900 bg-zinc-900 text-white"
              : "border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50"
          }`}
        >
          參數設定
        </button>
        <button
          type="button"
          onClick={() => setSubPage("stats")}
          className={`h-9 rounded-md border px-4 text-sm font-medium transition-colors ${
            subPage === "stats"
              ? "border-zinc-900 bg-zinc-900 text-white"
              : "border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50"
          }`}
        >
          命中率統計
        </button>
      </div>

      {subPage === "config" && (
        <Card
          title="分析參數設定"
          description="調整百家樂分析引擎的各項參數"
          action={
            <button
              type="button"
              className={btnSecondary}
              onClick={() => void loadConfig()}
              disabled={configLoading}
            >
              {configLoading ? "載入中…" : "重新整理"}
            </button>
          }
        >
          {configLoading ? (
            <p className="py-8 text-center text-sm text-zinc-500">載入中...</p>
          ) : (
            <>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {CONFIG_FIELDS.map(({ key, label, min, step }) => {
                  const entry = configEntries.find((e) => e.key === key);
                  return (
                    <label key={key} className="block space-y-1">
                      <span className="text-xs font-medium text-zinc-700">
                        {label}
                      </span>
                      <input
                        type="number"
                        min={min}
                        step={step}
                        className={inputClass}
                        value={configForm[key] ?? 0}
                        onChange={(e) =>
                          setConfigForm({
                            ...configForm,
                            [key]: Number(e.target.value),
                          })
                        }
                      />
                      {entry && (
                        <p className="text-[11px] text-zinc-400">
                          上次更新：
                          {new Date(entry.updated_at).toLocaleDateString(
                            "zh-TW",
                          )}
                        </p>
                      )}
                    </label>
                  );
                })}
              </div>

              <div className="mt-4 flex justify-end">
                <button
                  type="button"
                  className={btnPrimary}
                  onClick={() => void handleSaveConfig()}
                  disabled={configSaving}
                >
                  {configSaving ? "儲存中..." : "儲存參數"}
                </button>
              </div>
            </>
          )}
        </Card>
      )}

      {subPage === "stats" && (
        <>
          <Card
            title="命中率統計"
            description="近 7 天預測命中率概覽"
            action={
              <button
                type="button"
                className={btnSecondary}
                onClick={() => void loadStats()}
                disabled={statsLoading}
              >
                {statsLoading ? "載入中…" : "重新整理"}
              </button>
            }
          >
            {statsLoading || !stats ? (
              <p className="py-8 text-center text-sm text-zinc-500">載入中...</p>
            ) : (
              <div className="space-y-5">
                <div>
                  <p className="mb-2 text-xs font-semibold uppercase tracking-widest text-zinc-500">
                    整體
                  </p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <div className="rounded-md border border-zinc-200 bg-white px-4 py-3">
                      <p className="mb-1 text-[11px] font-semibold text-zinc-500">
                        全部預測
                      </p>
                      <RateBar
                        rate={stats.total.rate}
                        count={stats.total.count}
                      />
                    </div>
                    <div className="rounded-md border border-zinc-200 bg-white px-4 py-3">
                      <p className="mb-1 text-[11px] font-semibold text-zinc-500">
                        近期預測
                      </p>
                      <RateBar
                        rate={stats.recent.rate}
                        count={stats.recent.count}
                      />
                    </div>
                  </div>
                </div>

                {stats.by_type.length > 0 && (
                  <div>
                    <p className="mb-2 text-xs font-semibold uppercase tracking-widest text-zinc-500">
                      依類型
                    </p>
                    <div className="space-y-1.5">
                      {stats.by_type.map((item) => (
                        <div
                          key={item.session_type}
                          className="rounded-md border border-zinc-200 bg-white px-4 py-3"
                        >
                          <div className="mb-1 flex items-center gap-2">
                            <span className="text-[11px] font-semibold text-zinc-700">
                              {sessionTypeLabel(item.session_type)}
                            </span>
                          </div>
                          <RateBar rate={item.rate} count={item.count} />
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {stats.by_table.length > 0 && (
                  <div>
                    <p className="mb-2 text-xs font-semibold uppercase tracking-widest text-zinc-500">
                      依桌台
                    </p>
                    <div className="space-y-1.5">
                      {stats.by_table.map((item) => (
                        <div
                          key={item.table_id}
                          className="rounded-md border border-zinc-200 bg-white px-4 py-3"
                        >
                          <div className="mb-1 flex items-center gap-2">
                            <span className="font-mono text-[11px] font-semibold text-zinc-700">
                              {item.table_id}
                            </span>
                          </div>
                          <RateBar rate={item.rate} count={item.count} />
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </Card>

          <Card title="近期預測紀錄" description="最近 50 筆預測明細">
            {statsLoading ? (
              <p className="py-8 text-center text-sm text-zinc-500">載入中...</p>
            ) : predictions.length === 0 ? (
              <p className="py-8 text-center text-sm text-zinc-500">
                目前沒有預測紀錄
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-zinc-100 text-left text-[11px] font-semibold uppercase tracking-widest text-zinc-500">
                      <th className="pb-2 pr-4">桌台</th>
                      <th className="pb-2 pr-4">靴/局</th>
                      <th className="pb-2 pr-4">預測</th>
                      <th className="pb-2 pr-4">實際</th>
                      <th className="pb-2 pr-4">結果</th>
                      <th className="pb-2 pr-4">強度</th>
                      <th className="pb-2 pr-4">類型</th>
                      <th className="pb-2">時間</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100">
                    {predictions.map((pred) => (
                      <tr
                        key={pred.id}
                        className="text-zinc-700 hover:bg-zinc-50"
                      >
                        <td className="py-2 pr-4 font-mono text-xs">
                          {pred.table_id}
                        </td>
                        <td className="py-2 pr-4 text-xs text-zinc-500">
                          {pred.shoe}-{pred.round}
                        </td>
                        <td className="py-2 pr-4">
                          <Badge variant={predVariant(pred.prediction)}>
                            {predLabel(pred.prediction)}
                          </Badge>
                        </td>
                        <td className="py-2 pr-4">
                          {pred.actual ? (
                            <Badge variant={predVariant(pred.actual)}>
                              {predLabel(pred.actual)}
                            </Badge>
                          ) : (
                            <span className="text-xs text-zinc-300">—</span>
                          )}
                        </td>
                        <td className="py-2 pr-4">
                          {pred.is_correct === null ? (
                            <span className="text-xs text-zinc-400">待定</span>
                          ) : pred.is_correct ? (
                            <Badge variant="green">命中</Badge>
                          ) : (
                            <Badge variant="red">未中</Badge>
                          )}
                        </td>
                        <td className="py-2 pr-4 text-xs text-zinc-500">
                          {pred.signal_strength != null
                            ? Number(pred.signal_strength).toFixed(2)
                            : "—"}
                        </td>
                        <td className="py-2 pr-4 text-xs text-zinc-500">
                          {sessionTypeLabel(pred.session_type)}
                        </td>
                        <td className="py-2 text-xs text-zinc-500">
                          {new Date(pred.created_at).toLocaleString("zh-TW", {
                            month: "2-digit",
                            day: "2-digit",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}

      <Toast message={toast} />
    </div>
  );
}
