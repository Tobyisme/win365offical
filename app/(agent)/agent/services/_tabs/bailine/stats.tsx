"use client";

// bailine / stats — ported from upstream BacStatsTab.tsx.
//
// Upstream rendered the 7-day trend with chart.js + react-chartjs-2; win369
// doesn't ship either library, and shipping chart.js just for one small
// sparkline is disproportionate. We draw an inline SVG line/area chart
// instead — same data transformation, simpler footprint. Everything else is
// a direct port through the win369 admin-proxy via apiFetch.

import { useEffect, useMemo, useState } from "react";

import { useBailineApi } from "./_lib/api";
import type { BacPrediction, BacStats } from "./_lib/api";

type BadgeVariant = "blue" | "red" | "green" | "slate";

/* ───────── helpers ───────── */

function predLabel(val: string | null): string {
  if (!val) return "—";
  if (val === "player") return "閒";
  if (val === "banker") return "莊";
  if (val === "tie") return "和";
  return val;
}

function predVariant(val: string | null): BadgeVariant {
  if (val === "player") return "blue";
  if (val === "banker") return "red";
  if (val === "tie") return "green";
  return "slate";
}

function sessionTypeLabel(t: string): string {
  if (t === "follow") return "跟牌";
  if (t === "scan") return "掃描";
  if (t === "auto_scan") return "自動掃";
  return t;
}

/* ───────── Inline UI primitives ───────── */

function Card({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-md border border-zinc-200 bg-white">
      <header className="border-b border-zinc-100 px-4 py-3">
        <h3 className="text-sm font-semibold text-zinc-900">{title}</h3>
        {description && (
          <p className="mt-0.5 text-xs text-zinc-500">{description}</p>
        )}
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

/* ───────── Daily chart from predictions ───────── */

type DailyPoint = { label: string; rate: number; total: number };

function buildDailyChart(predictions: BacPrediction[]): DailyPoint[] {
  const dayMap = new Map<string, { hit: number; total: number }>();
  for (const p of predictions) {
    if (p.is_correct === null) continue;
    const day = new Date(p.created_at).toLocaleDateString("zh-TW", {
      month: "2-digit",
      day: "2-digit",
    });
    const entry = dayMap.get(day) ?? { hit: 0, total: 0 };
    entry.total++;
    if (p.is_correct) entry.hit++;
    dayMap.set(day, entry);
  }
  return Array.from(dayMap.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([label, v]) => ({
      label,
      total: v.total,
      rate: v.total > 0 ? Math.round((v.hit / v.total) * 100) : 0,
    }));
}

// Inline SVG sparkline. Width is responsive via viewBox + preserveAspectRatio;
// we draw a 0-100% y-axis so the visual always reflects percentage ticks.
function DailyTrendChart({ data }: { data: DailyPoint[] }) {
  if (data.length === 0) {
    return (
      <p className="py-6 text-center text-xs text-zinc-400">數據不足</p>
    );
  }
  const W = 600;
  const H = 200;
  const PAD_L = 32;
  const PAD_R = 12;
  const PAD_T = 12;
  const PAD_B = 26;
  const innerW = W - PAD_L - PAD_R;
  const innerH = H - PAD_T - PAD_B;

  // With only one point, stretch it across the plot to avoid a div-by-zero.
  const stepX = data.length > 1 ? innerW / (data.length - 1) : innerW;

  const pts = data.map((d, i) => {
    const x = PAD_L + i * stepX;
    const y = PAD_T + innerH - (Math.max(0, Math.min(100, d.rate)) / 100) * innerH;
    return { x, y, d };
  });

  const linePath = pts
    .map((p, i) => (i === 0 ? `M ${p.x} ${p.y}` : `L ${p.x} ${p.y}`))
    .join(" ");
  const areaPath =
    linePath +
    ` L ${pts[pts.length - 1].x} ${PAD_T + innerH} L ${pts[0].x} ${PAD_T + innerH} Z`;

  const yTicks = [0, 25, 50, 75, 100];

  return (
    <div className="h-64 w-full">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        className="h-full w-full"
        role="img"
        aria-label="近 7 天命中率趨勢"
      >
        {yTicks.map((t) => {
          const y = PAD_T + innerH - (t / 100) * innerH;
          return (
            <g key={t}>
              <line
                x1={PAD_L}
                x2={W - PAD_R}
                y1={y}
                y2={y}
                stroke="rgba(0,0,0,0.06)"
                strokeWidth={1}
              />
              <text
                x={PAD_L - 6}
                y={y + 3}
                textAnchor="end"
                fontSize={10}
                fill="#71717a"
              >
                {t}%
              </text>
            </g>
          );
        })}

        <path d={areaPath} fill="rgba(16, 185, 129, 0.12)" />
        <path
          d={linePath}
          fill="none"
          stroke="#10b981"
          strokeWidth={2}
          strokeLinejoin="round"
          strokeLinecap="round"
        />

        {pts.map((p) => (
          <g key={`${p.d.label}`}>
            <circle cx={p.x} cy={p.y} r={3.5} fill="#10b981" />
            <text
              x={p.x}
              y={H - 8}
              textAnchor="middle"
              fontSize={10}
              fill="#71717a"
            >
              {p.d.label}
            </text>
            <title>{`${p.d.label}: ${p.d.rate}% / ${p.d.total}`}</title>
          </g>
        ))}
      </svg>
    </div>
  );
}

/* ───────── Main ───────── */

export default function BailineStatsTab() {
  const bailineApi = useBailineApi();
  const [stats, setStats] = useState<BacStats | null>(null);
  const [predictions, setPredictions] = useState<BacPrediction[]>([]);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState("");

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(""), 2500);
  };

  const load = async () => {
    setLoading(true);
    try {
      const [statsRes, predsRes] = await Promise.all([
        bailineApi.stats.get(7),
        bailineApi.stats.predictions(200),
      ]);
      setStats(statsRes);
      setPredictions(predsRes.predictions);
    } catch {
      showToast("載入統計失敗");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    const init = async () => {
      setLoading(true);
      try {
        const [statsRes, predsRes] = await Promise.all([
          bailineApi.stats.get(7),
          bailineApi.stats.predictions(200),
        ]);
        if (cancelled) return;
        setStats(statsRes);
        setPredictions(predsRes.predictions);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void init();
    return () => {
      cancelled = true;
    };
  }, [bailineApi]);

  const chartData = useMemo(() => buildDailyChart(predictions), [predictions]);
  const sortedTables = useMemo(
    () => (stats ? [...stats.by_table].sort((a, b) => b.rate - a.rate) : []),
    [stats],
  );

  const btnSecondary =
    "inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-md border border-zinc-200 bg-white text-sm font-medium text-zinc-700 hover:bg-zinc-100 transition-colors disabled:opacity-50";

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div />
        <button
          type="button"
          className={btnSecondary}
          onClick={() => void load()}
          disabled={loading}
        >
          {loading ? "載入中…" : "重新整理"}
        </button>
      </div>

      {loading && !stats ? (
        <p className="py-12 text-center text-sm text-zinc-500">載入中...</p>
      ) : stats ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Card title="整體命中率" description="全部預測">
              <div className="flex items-end gap-2">
                <span className="text-4xl font-bold text-zinc-900">
                  {Math.round(stats.total.rate)}%
                </span>
                <span className="mb-1 text-sm text-zinc-500">
                  / {stats.total.count} 筆
                </span>
              </div>
            </Card>
            <Card title="近期命中率" description="近期預測">
              <div className="flex items-end gap-2">
                <span className="text-4xl font-bold text-emerald-600">
                  {Math.round(stats.recent.rate)}%
                </span>
                <span className="mb-1 text-sm text-zinc-500">
                  / {stats.recent.count} 筆
                </span>
              </div>
            </Card>
            <Card title="按類型" description="跟牌 / 掃描">
              {stats.by_type.length === 0 ? (
                <p className="text-xs text-zinc-400">無數據</p>
              ) : (
                <div className="space-y-2">
                  {stats.by_type.map((item) => (
                    <div key={item.session_type}>
                      <p className="mb-0.5 text-xs font-semibold text-zinc-700">
                        {sessionTypeLabel(item.session_type)}
                      </p>
                      <RateBar rate={item.rate} count={item.count} />
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>

          <Card title="近 7 天命中率趨勢" description="每日命中率變化">
            <DailyTrendChart data={chartData} />
          </Card>

          <Card title="按桌命中率排行" description="由高到低排列">
            {sortedTables.length === 0 ? (
              <p className="py-6 text-center text-xs text-zinc-400">無數據</p>
            ) : (
              <div className="space-y-1.5">
                {sortedTables.map((item, idx) => (
                  <div
                    key={item.table_id}
                    className="rounded-md border border-zinc-200 bg-white px-4 py-2.5"
                  >
                    <div className="mb-1 flex items-center gap-2">
                      <span className="text-xs font-bold text-zinc-500">
                        #{idx + 1}
                      </span>
                      <span className="font-mono text-xs font-semibold text-zinc-700">
                        {item.table_id}
                      </span>
                    </div>
                    <RateBar rate={item.rate} count={item.count} />
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card title="近期預測紀錄" description="最近 50 筆">
            {predictions.length === 0 ? (
              <p className="py-6 text-center text-xs text-zinc-400">無紀錄</p>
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
                    {predictions.slice(0, 50).map((pred) => (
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
      ) : null}

      <Toast message={toast} />
    </div>
  );
}
