"use client";

// bailine / analysis — ported from upstream BacAnalysisTab.tsx.
//
// Upstream had two sub-pages (參數設定 / 命中率統計). The 命中率統計 page pulled
// /api/admin/stats + /api/admin/predictions, both of which bailine intentionally
// returns 501 on when called with X-Agent-Scope — stats aren't per-agent. We
// keep only the 參數設定 sub-page for agent scope. Super-admin bailine keeps
// its own full dashboard elsewhere.

import { useEffect, useState } from "react";

import { ApiError } from "@/app/lib/api";

import { useBailineApi } from "./_lib/api";
import type { BacConfigEntry } from "./_lib/api";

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

function Toast({ message }: { message: string }) {
  if (!message) return null;
  return (
    <div className="fixed bottom-6 right-6 z-50 rounded-md border border-zinc-200 bg-white px-4 py-2.5 text-sm font-medium text-zinc-800 shadow-lg">
      {message}
    </div>
  );
}

/* ───────── Main ───────── */

export default function BailineAnalysisTab() {
  const bailineApi = useBailineApi();
  const [configEntries, setConfigEntries] = useState<BacConfigEntry[]>([]);
  const [configForm, setConfigForm] = useState<Record<string, number>>({});
  const [configLoading, setConfigLoading] = useState(true);
  const [configSaving, setConfigSaving] = useState(false);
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

  useEffect(() => {
    let cancelled = false;
    const init = async () => {
      setConfigLoading(true);
      try {
        const res = await bailineApi.analysis.getConfig();
        if (cancelled) return;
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
      } finally {
        if (!cancelled) setConfigLoading(false);
      }
    };
    void init();
    return () => {
      cancelled = true;
    };
  }, [bailineApi]);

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

      <Toast message={toast} />
    </div>
  );
}
